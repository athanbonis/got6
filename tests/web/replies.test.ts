import { expect, test } from "vitest"
import { ownerMessages } from "../../src/shared/got6Notes.js"
import type { Agent, Message, Reaction } from "../../src/shared/types.js"
import { acknowledgedIds, latestPerPane, quoteFor, reactionChips, replyStripText, snippet } from "../../web/src/replies.js"

const ME = "Ada Lovelace"

function base(id: string, paneId = "w1:p1") {
  return { id, paneId, workspaceId: "w1", agentName: "alpha", agentType: "claude", at: "2026-11-25T10:00:00Z" }
}

function prompt(id: string, text = "go", replyTo?: string): Message {
  return { ...base(id), kind: "prompt", text, queued: false, ...(replyTo === undefined ? {} : { replyTo }) }
}

function reply(id: string, text = "done", replyTo?: string): Message {
  return { ...base(id), kind: "reply", text, transcriptPath: "", ...(replyTo === undefined ? {} : { replyTo }) }
}

function reaction(messageId: string, emoji: Reaction["emoji"]): Reaction {
  return { messageId, emoji, at: "2026-11-25T10:00:00Z" }
}

test("reaction chips: 👍 then ✅, each once, only the message's own", () => {
  const reactions = [reaction("m1", "✅"), reaction("m2", "👍"), reaction("m1", "👍"), reaction("m1", "✅")]
  expect(reactionChips(reactions).get("m1")).toEqual(["👍", "✅"])
  expect(reactionChips(reactions).get("m2")).toEqual(["👍"])
  expect(reactionChips(reactions).get("m3")).toBeUndefined()
})

test("acknowledged ids are the messages with a ✅", () => {
  expect(acknowledgedIds([reaction("m1", "✅"), reaction("m2", "👍")])).toEqual(new Set(["m1"]))
})

test("snippet: plain text, one line, at most 80 characters", () => {
  expect(snippet("**Done.**\n\nMerge `main`?")).toBe("Done. Merge main?")
  expect(snippet("x".repeat(80))).toBe("x".repeat(80))
  expect(snippet("x".repeat(81))).toBe(`${"x".repeat(80)}…`)
  expect(snippet("😀".repeat(81))).toBe(`${"😀".repeat(80)}…`)
})

test("reply strip names the agent and quotes the start of its message", () => {
  expect(replyStripText(reply("r1", "PR is up: **#12**. Merge it?"), ME)).toBe("Replying to alpha: PR is up: #12. Merge it?")
})

test("quote: none without replyTo", () => {
  expect(quoteFor(prompt("p1"), undefined, new Map(), ME)).toBeNull()
})

test("quote: a lead reply to a hidden Got6 note shows as a plain new message", () => {
  const note: Message = { ...base("n1"), kind: "prompt", text: "eta replied", queued: false, source: "got6", noteKind: "wake" }
  const answer = reply("r1", "The search is running.", "n1")
  const shown = ownerMessages([prompt("p0", "hi"), note, answer])
  const byId = new Map(shown.map((message) => [message.id, message]))
  expect(quoteFor(answer, shown[0], byId, ME)).toBeNull()
})

test("quote: the original's author and start, or none when the owner can't see it", () => {
  const original = reply("r1", "Shall I _merge_ it?")
  const mine = prompt("p2", "yes", "r1")
  const byId = new Map([[original.id, original], [mine.id, mine]])
  expect(quoteFor(mine, original, byId, ME)).toEqual({ kind: "found", id: "r1", text: "↪ alpha: Shall I merge it?" })
  expect(quoteFor(prompt("p3", "and?", "gone"), mine, byId, ME)).toBeNull()
  expect(quoteFor(reply("r2", "ok", "p2"), original, byId, ME)).toEqual({ kind: "found", id: "p2", text: "↪ Ada Lovelace: yes" })
})

test("quote: an agent reply to the prompt right above it shows none", () => {
  const ask = prompt("p1", "do it")
  const answer = reply("r1", "done", "p1")
  const byId = new Map([[ask.id, ask], [answer.id, answer]])
  expect(quoteFor(answer, ask, byId, ME)).toBeNull()
  expect(quoteFor(prompt("p2", "again", "p1"), ask, byId, ME)).toEqual({ kind: "found", id: "p1", text: "↪ Ada Lovelace: do it" })
})

test("latest per pane: the newest message of any kind to or from each pane", () => {
  const other: Message = { ...base("o1", "w1:p2"), kind: "reply", text: "x", transcriptPath: "" }
  expect(latestPerPane([reply("r1"), prompt("p1"), other])).toEqual(new Set(["p1", "o1"]))
  expect(latestPerPane([prompt("p1"), reply("r1")])).toEqual(new Set(["r1"]))
})

test("reply strip to my own message names me", () => {
  expect(replyStripText(prompt("p1", "ship it"), ME)).toBe("Replying to Ada Lovelace: ship it")
})

test("a prompt the lead sent is quoted under the lead's name", () => {
  const fromLead: Message = { ...prompt("p1", "ship it"), lead: "Got6" } as Message
  expect(replyStripText(fromLead, ME)).toBe("Replying to Got6: ship it")
  const answer = reply("r1", "done", "p1")
  expect(quoteFor(answer, undefined, new Map([[fromLead.id, fromLead]]), ME)).toEqual({ kind: "found", id: "p1", text: "↪ Got6: ship it" })
})

function liveAgent(paneId: string, name: string, gone = false): Agent {
  return { paneId, tabId: "w1:t1", workspaceId: "w1", name, agentType: "claude", status: "idle", sessionId: null, cwd: "", managed: true, gone, subagents: [], usage: null, delegate: false, model: null, avatar: null }
}

test("quotes and the reply strip name a live agent by its current name, a closed one by the stored name", () => {
  const original = reply("r1", "Shall I merge it?")
  const mine = prompt("p2", "yes", "r1")
  const byId = new Map([["r1", original]])
  const live = new Map([["w1:p1", liveAgent("w1:p1", "fixer")]])
  expect(quoteFor(mine, original, byId, ME, live)).toEqual({ kind: "found", id: "r1", text: "↪ fixer: Shall I merge it?" })
  expect(replyStripText(original, ME, live)).toBe("Replying to fixer: Shall I merge it?")
  const closed = new Map([["w1:p1", liveAgent("w1:p1", "fixer", true)]])
  expect(replyStripText(original, ME, closed)).toBe("Replying to alpha: Shall I merge it?")
})

test("a pane whose handover holds a typed message offers no 👍", async () => {
  const { heldPanes, latestPerPane } = await import("../../web/src/replies.js")
  const reply = { kind: "reply", id: "q", workspaceId: "w", paneId: "p1", agentName: "a", agentType: "claude", at: "", text: "?", transcriptPath: "" } as never
  expect([...latestPerPane([reply])]).toEqual(["q"])
  expect([...latestPerPane([reply], undefined, new Set(["p1"]))]).toEqual([])
  expect([...heldPanes([{ paneId: "p1", handover: { phase: "starting", held: true } }, { paneId: "p2", handover: { phase: "starting" } }] as never)]).toEqual(["p1"])
})
