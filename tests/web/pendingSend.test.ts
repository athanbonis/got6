import { afterEach, expect, test, vi } from "vitest"
import { REPLY_INSTRUCTION, type Message } from "../../src/shared/types.js"
import { draftForSend, joinDraft, withoutSegment } from "../../web/src/drafts.js"
import { CONFIRMED_GRACE_MS, RESTORED_GRACE_MS, isPendingMessageId, pendingMessageId, reconcile, retryCommand, retryCommandAsk, savedDraft, shownDraft } from "../../web/src/pendingSend.js"
import { PendingStore } from "../../web/src/pendingStore.js"

const AGENT = { paneId: "w1:p1", workspaceId: "w1", name: "alpha", agentType: "claude" }
const BOX = "w1"

afterEach(() => {
  vi.useRealTimers()
})

function prompt(id: string, text: string, paneId = AGENT.paneId): Message {
  return { id, kind: "prompt", workspaceId: "w1", paneId, agentName: "alpha", agentType: "claude", at: "2026-12-18T10:00:00.000Z", text, queued: false }
}

class Disk implements Storage {
  private data = new Map<string, string>()
  get length(): number {
    return this.data.size
  }
  clear(): void {
    this.data.clear()
  }
  getItem(key: string): string | null {
    return this.data.get(key) ?? null
  }
  key(index: number): string | null {
    return [...this.data.keys()][index] ?? null
  }
  removeItem(key: string): void {
    this.data.delete(key)
  }
  setItem(key: string, value: string): void {
    this.data.set(key, value)
  }
}

function begin(store: PendingStore, text: string, messages: Message[] = []): string {
  return store.begin({ draftKey: BOX, agent: AGENT, typed: text, text, replyTo: null, images: [], pastes: [], at: "2026-12-18T10:00:01.000Z", messages })
}

// What a channel shows now, and the sends the feed has taken over.
function view(store: PendingStore, feed: Message[], now = Date.now()) {
  const rec = reconcile(store.snapshot(), feed, store.aliasMap(), now)
  store.settle(rec.settled, rec.aliases)
  return rec
}

const own = (messages: Message[]): Message[] => messages.filter((message) => message.kind === "prompt")

test("confirm: the bubble shows at once, and the server's message takes its place under the same key", () => {
  const store = new PendingStore(new Disk())
  const key = begin(store, "deploy it")
  const first = view(store, [])
  expect(own(first.messages).map((message) => message.id)).toEqual([pendingMessageId(key)])
  expect(first.views.get(pendingMessageId(key))?.status).toBe("pending")

  store.confirm(key, "m1")
  expect(own(view(store, []).messages)).toHaveLength(1)

  const done = view(store, [prompt("m1", "deploy it")])
  expect(own(done.messages).map((message) => message.id)).toEqual(["m1"])
  expect(done.aliases.get("m1")).toBe(pendingMessageId(key))
  expect(done.views.size).toBe(0)
  // The next render still gives the row its old key, so it is never remounted.
  expect(view(store, [prompt("m1", "deploy it")]).aliases.get("m1")).toBe(pendingMessageId(key))
  expect(store.snapshot()).toEqual([])
})

test("the saved draft keeps the text while it goes, and only the box is cleared", () => {
  const store = new PendingStore(new Disk())
  begin(store, "deploy it")
  // The box shows nothing; the saved draft still holds the text.
  expect(savedDraft(store.snapshot(), BOX, "")).toBe("deploy it")
  expect(savedDraft(store.snapshot(), BOX, "and then")).toBe("deploy it\nand then")
  // A box opened now does not show it again: it is a bubble.
  expect(shownDraft(store.snapshot(), BOX, "deploy it")).toBe("")
  expect(shownDraft(store.snapshot(), BOX, "deploy it\nand then")).toBe("and then")
})

test("the draft is cleared only when the server confirms", () => {
  const store = new PendingStore(new Disk())
  const key = begin(store, "deploy it")
  let stored = savedDraft(store.snapshot(), BOX, "")
  expect(stored).toBe("deploy it")
  store.confirm(key, "m1")
  stored = draftForSend(stored, "deploy it", "sent")
  expect(stored).toBe("")
  expect(savedDraft(store.snapshot(), BOX, "")).toBe("")
})

test("fail and retry: Not sent keeps the text, Retry sends the same text once under the same key", () => {
  const store = new PendingStore(new Disk())
  const key = begin(store, "deploy it")
  const seen: string[] = []
  store.on(BOX, (event) => seen.push(event.kind))
  store.fail(key, "engine")
  expect(seen).toEqual([])
  const failed = view(store, [])
  expect(failed.views.get(pendingMessageId(key))?.status).toBe("failed")
  expect(failed.messages.at(-1)?.kind === "prompt" && failed.messages.at(-1)).toMatchObject({ text: "deploy it" })
  // The failed text is back in the box in front of newer text, and is no longer "going".
  expect(draftForSend("later", "deploy it", "failed")).toBe("deploy it\nlater")
  expect(savedDraft(store.snapshot(), BOX, "deploy it")).toBe("deploy it")

  const entry = store.retry(key)
  expect(entry?.text).toBe("deploy it")
  expect(store.retry(key)).toBeNull()
  expect(seen).toEqual([])
  expect(view(store, []).views.get(pendingMessageId(key))?.status).toBe("pending")
  // Retried text leaves the box and stays in the saved draft until confirm.
  expect(withoutSegment("deploy it\nlater", "deploy it")).toBe("later")
  expect(savedDraft(store.snapshot(), BOX, "later")).toBe("deploy it\nlater")

  store.confirm(key, "m2")
  expect(own(view(store, [prompt("m2", "deploy it")]).messages).map((message) => message.id)).toEqual(["m2"])
})

test("a failed retry is Not sent again, and a failure never matches a message that arrives", () => {
  const store = new PendingStore(new Disk())
  const key = begin(store, "deploy it")
  store.fail(key, "engine")
  store.retry(key)
  store.fail(key, "network")
  expect(view(store, []).views.get(pendingMessageId(key))?.status).toBe("failed")
  // Someone sends the same words later: that message is its own, the failed bubble stays.
  const feed = view(store, [prompt("m9", "deploy it")])
  expect(own(feed.messages).map((message) => message.id)).toEqual(["m9", pendingMessageId(key)])
})

test("sending the same text again from the box replaces its Not sent bubble, so it is not shown twice", () => {
  const store = new PendingStore(new Disk())
  const key = begin(store, "deploy it")
  store.fail(key, "engine")
  const second = begin(store, "deploy it")
  expect(store.snapshot().map((entry) => entry.key)).toEqual([second])
})

test("no duplicate when the feed shows the message before the answer comes", () => {
  const store = new PendingStore(new Disk())
  const key = begin(store, "deploy it", [prompt("m0", "old")])
  const echo = view(store, [prompt("m0", "old"), prompt("m1", "deploy it")])
  expect(own(echo.messages).map((message) => message.id)).toEqual(["m0", "m1"])
  expect(echo.aliases.get("m1")).toBe(pendingMessageId(key))
  // The answer arrives after: nothing to confirm any more, nothing shows twice.
  store.confirm(key, "m1")
  store.fail(key, "engine")
  expect(own(view(store, [prompt("m0", "old"), prompt("m1", "deploy it")]).messages).map((message) => message.id)).toEqual(["m0", "m1"])
  expect(store.snapshot()).toEqual([])
})

test("two sends of the same text each take their own message, in order", () => {
  const store = new PendingStore(new Disk())
  const a = begin(store, "ok")
  const b = begin(store, "ok")
  const feed = view(store, [prompt("m1", "ok"), prompt("m2", "ok")])
  expect(feed.aliases.get("m1")).toBe(pendingMessageId(a))
  expect(feed.aliases.get("m2")).toBe(pendingMessageId(b))
  expect(own(feed.messages)).toHaveLength(2)
})

test("an answer by id wins over a look-alike", () => {
  const store = new PendingStore(new Disk())
  const key = begin(store, "ok")
  store.confirm(key, "m2")
  const feed = view(store, [prompt("m1", "ok"), prompt("m2", "ok")])
  expect(feed.aliases.get("m2")).toBe(pendingMessageId(key))
  expect(feed.aliases.has("m1")).toBe(false)
})

test("reload while pending: the server has it, so it shows once", () => {
  const disk = new Disk()
  const before = new PendingStore(disk)
  begin(before, "deploy it", [prompt("m0", "old")])
  const after = new PendingStore(disk)
  const feed = view(after, [prompt("m0", "old"), prompt("m1", "deploy it")])
  expect(own(feed.messages).map((message) => message.id)).toEqual(["m0", "m1"])
  expect(feed.views.size).toBe(0)
  expect(after.snapshot()).toEqual([])
  expect(new PendingStore(disk).snapshot()).toEqual([])
})

test("reload while pending to the lead: the stored copy lost a trailing reply template, and it still shows once", () => {
  const disk = new Disk()
  begin(new PendingStore(disk), `deploy it\n\n${REPLY_INSTRUCTION}`)
  const after = new PendingStore(disk)
  const feed = view(after, [prompt("m1", "deploy it")])
  expect(own(feed.messages).map((message) => message.id)).toEqual(["m1"])
  expect(after.snapshot()).toEqual([])
})

test("reload while pending: the server does not have it, so it shows as Not sent with its text, and Retry sends it", () => {
  vi.useFakeTimers()
  const disk = new Disk()
  const key = begin(new PendingStore(disk), "deploy it", [prompt("m0", "old")])
  const after = new PendingStore(disk)
  vi.advanceTimersByTime(RESTORED_GRACE_MS)
  const feed = view(after, [prompt("m0", "old")])
  expect(feed.views.get(pendingMessageId(key))?.status).toBe("failed")
  expect(feed.messages.at(-1)).toMatchObject({ kind: "prompt", text: "deploy it" })
  expect(after.retry(key)?.text).toBe("deploy it")
  after.confirm(key, "m1")
  expect(own(view(after, [prompt("m0", "old"), prompt("m1", "deploy it")]).messages).map((message) => message.id)).toEqual(["m0", "m1"])
})

test("reload after the answer: nothing is shown twice, a stale bubble is dropped", () => {
  const disk = new Disk()
  const store = new PendingStore(disk)
  const key = begin(store, "deploy it")
  store.confirm(key, "m1")
  const after = new PendingStore(disk)
  expect(after.snapshot()[0]).toMatchObject({ status: "pending", confirmedId: "m1" })
  expect(view(after, [prompt("m1", "deploy it")]).views.size).toBe(0)
  const late = begin(after, "other")
  after.confirm(late, "m5")
  expect(view(after, [], Date.now() + CONFIRMED_GRACE_MS + 1000).messages).toEqual([])
})

test("a message the server kept for later (a handover) leaves no bubble", () => {
  const store = new PendingStore(new Disk())
  const key = begin(store, "deploy it")
  store.confirm(key, null)
  expect(view(store, []).messages).toEqual([])
})

test("another box's sends and other panes' messages are not mixed in", () => {
  const store = new PendingStore(new Disk())
  const key = begin(store, "deploy it")
  const mine = store.snapshot().filter((entry) => entry.draftKey === "other")
  expect(reconcile(mine, [], new Map(), 0).messages).toEqual([])
  const feed = view(store, [prompt("m1", "deploy it", "w1:p2")])
  expect(feed.aliases.has("m1")).toBe(false)
  expect(isPendingMessageId(pendingMessageId(key))).toBe(true)
})

test("withoutSegment takes a standing piece out of the draft and leaves text typed after it", () => {
  expect(withoutSegment("a", "a")).toBe("")
  expect(withoutSegment("a\nb", "a")).toBe("b")
  expect(withoutSegment("a\nb", "b")).toBe("a")
  expect(withoutSegment("a\nb\nc", "b")).toBe("a\nc")
  expect(withoutSegment("a and b", "a")).toBe("a and b")
  expect(withoutSegment("ab\na", "a")).toBe("ab")
  expect(joinDraft(["a", "b"], "")).toBe("a\nb")
  expect(joinDraft([], "c")).toBe("c")
})

test("a send cut by a reload is not marked failed by the old page, so the message the slow server stores later takes its bubble", () => {
  vi.useFakeTimers()
  const disk = new Disk()
  const before = new PendingStore(disk)
  const key = begin(before, "check the tests", [prompt("old", "earlier")])
  // The reload aborts the request: the old page's send fails with "network" while the page unloads.
  before.markLeaving(true)
  before.fail(key, "network")
  const after = new PendingStore(disk)
  expect(view(after, [prompt("old", "earlier")]).views.get(pendingMessageId(key))?.status).toBe("pending")
  const feed = view(after, [prompt("old", "earlier"), prompt("m1", "check the tests")])
  expect(own(feed.messages).map((message) => message.id)).toEqual(["old", "m1"])
  expect(after.snapshot()).toEqual([])
})

test("reload while a slow server holds it: the clock stays, Retry does nothing, and the late message takes the bubble once", () => {
  vi.useFakeTimers()
  const disk = new Disk()
  const key = begin(new PendingStore(disk), "ship it", [prompt("m0", "old")])
  const after = new PendingStore(disk)
  vi.advanceTimersByTime(RESTORED_GRACE_MS - 1000)
  expect(view(after, [prompt("m0", "old")]).views.get(pendingMessageId(key))?.status).toBe("pending")
  expect(after.retry(key)).toBeNull()
  const feed = view(after, [prompt("m0", "old"), prompt("m1", "ship it")])
  expect(own(feed.messages).map((message) => message.id)).toEqual(["m0", "m1"])
  expect(after.snapshot()).toEqual([])
})

test("a restored send that turned Not sent still takes a message that comes later, so it is not shown twice", () => {
  vi.useFakeTimers()
  const disk = new Disk()
  const key = begin(new PendingStore(disk), "ship it")
  const after = new PendingStore(disk)
  vi.advanceTimersByTime(RESTORED_GRACE_MS)
  expect(view(after, []).views.get(pendingMessageId(key))?.status).toBe("failed")
  expect(own(view(after, [prompt("m1", "ship it")]).messages).map((message) => message.id)).toEqual(["m1"])
})

test("a cancelled leave: the page is still here a little later, so the failure counts and shows as Not sent", () => {
  vi.useFakeTimers()
  const store = new PendingStore(new Disk())
  const key = begin(store, "go on")
  store.markLeaving(true)
  store.fail(key, "network")
  expect(store.snapshot()[0].status).toBe("pending")
  vi.advanceTimersByTime(3000)
  expect(store.snapshot()[0].status).toBe("failed")
})

test("without the unload guard the cut send is stored as a plain failure and the message shows as a second bubble", () => {
  const disk = new Disk()
  const before = new PendingStore(disk)
  const key = begin(before, "check the tests")
  before.fail(key, "network")
  const after = new PendingStore(disk)
  expect(own(view(after, [prompt("m1", "check the tests")]).messages).map((message) => message.id)).toEqual(["m1", pendingMessageId(key)])
})

test("failure with a bubble: the box stays empty and the text is kept in the bubble, not in the draft", () => {
  const store = new PendingStore(new Disk())
  const key = begin(store, "run it")
  store.fail(key, "engine")
  const entry = store.snapshot()[0]
  expect(entry.typed).toBe("run it")
  expect(entry.status).toBe("failed")
  expect(savedDraft(store.snapshot(), BOX, "")).toBe("")
  expect(shownDraft(store.snapshot(), BOX, "")).toBe("")
})

test("Edit puts the text back in front of what was typed and drops the bubble", () => {
  const store = new PendingStore(new Disk())
  const key = begin(store, "run it")
  const events: string[] = []
  store.on(BOX, (event) => events.push(`${event.kind}:${event.entry.typed}`))
  expect(store.edit(key)).toBeNull()
  store.fail(key, "engine")
  const edited = store.edit(key)
  expect(edited?.typed).toBe("run it")
  expect(events).toEqual(["edit:run it"])
  expect(store.snapshot()).toEqual([])
  expect(draftForSend("more", edited?.typed ?? "", "failed")).toBe("run it\nmore")
  expect(store.retry(key)).toBeNull()
})

test("Edit then Send sends once: only the new send is in the list, and the old bubble cannot be retried", () => {
  const store = new PendingStore(new Disk())
  const first = begin(store, "run it")
  store.fail(first, "engine")
  store.edit(first)
  const second = begin(store, "run it")
  expect(store.snapshot().map((entry) => entry.key)).toEqual([second])
  expect(store.retry(first)).toBeNull()
  store.confirm(second, "m1")
  expect(own(view(store, [prompt("m1", "run it")]).messages)).toHaveLength(1)
})

const at = (id: string, text: string, time: string): Message => ({ ...prompt(id, text), at: `2026-12-18T${time}.000Z` })
const replyAt = (id: string, text: string, time: string): Message => ({ id, kind: "reply", workspaceId: "w1", paneId: AGENT.paneId, agentName: "alpha", agentType: "claude", at: `2026-12-18T${time}.000Z`, text, transcriptPath: "" })

function beginAt(store: PendingStore, text: string, time: string): string {
  return store.begin({ draftKey: BOX, agent: AGENT, typed: text, text, replyTo: null, images: [], pastes: [], at: `2026-12-18T${time}.000Z`, messages: [] })
}

test("dismiss: a Not sent bubble goes, and a reload does not bring it back", () => {
  const disk = new Disk()
  const store = new PendingStore(disk)
  const key = begin(store, "It's very nice!")
  store.fail(key, "lead_unavailable")
  expect(store.dismiss(key)).toBe(true)
  expect(view(store, []).messages).toEqual([])
  expect(new PendingStore(disk).snapshot()).toEqual([])
  // A second press does nothing.
  expect(store.dismiss(key)).toBe(false)
})

test("dismiss: a send still going cannot be dismissed", () => {
  const store = new PendingStore(new Disk())
  const key = begin(store, "deploy it")
  expect(store.dismiss(key)).toBe(false)
  expect(store.snapshot()).toHaveLength(1)
})

test("order: Not sent bubbles show where they were sent, not under newer talk", () => {
  const store = new PendingStore(new Disk())
  const nice = beginAt(store, "It's very nice!", "17:31:00")
  store.fail(nice, "lead_unavailable")
  const clear = beginAt(store, "/clear", "17:39:00")
  store.fail(clear, "lead_unavailable")
  const feed = [at("m1", "earlier", "17:20:00"), at("m2", "status?", "17:47:00"), replyAt("r2", "all fine", "17:47:30")]
  const ids = view(store, feed).messages.map((message) => message.id)
  expect(ids).toEqual(["m1", pendingMessageId(nice), pendingMessageId(clear), "m2", "r2"])
})

test("order: a send still going stays last, whatever the clocks say", () => {
  const store = new PendingStore(new Disk())
  const key = beginAt(store, "deploy it", "17:00:00")
  const ids = view(store, [at("m1", "later on the server clock", "17:05:00")]).messages.map((message) => message.id)
  expect(ids).toEqual(["m1", pendingMessageId(key)])
})

test("retry of a command asks first", () => {
  expect(retryCommand("/clear")).toBe("/clear")
  expect(retryCommand("  /compact keep the plan")).toBe("/compact")
  expect(retryCommand("It's very nice!")).toBeNull()
  expect(retryCommand("see /tmp/x")).toBeNull()
  expect(retryCommand("/")).toBeNull()
  expect(retryCommandAsk("/clear", "Lead")).toBe("/clear is a command, not a message. Send it to Lead again?")
})
