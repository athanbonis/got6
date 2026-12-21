import { expect, test } from "vitest"
import type { Message } from "../../src/shared/types.js"
import { ownerMessages } from "../../src/shared/got6Notes.js"
import { HEARD_CHARS, isQuietReply, latestForOwner, isQuietText, promptsSinceReply, QUIET_MARKER, quietHeard } from "../../src/shared/quietReply.js"
import { isUnreadMessage } from "../../src/shared/unread.js"
import { waitsForYou } from "../../src/shared/needsYou.js"
import { phoneMessages } from "../../src/shared/phone.js"

type Prompt = Extract<Message, { kind: "prompt" }>
const base = { workspaceId: "w1", paneId: "lead", agentName: "Boss", agentType: "claude" }
const prompt = (id: string, extra: Partial<Prompt> = {}): Prompt => ({ ...base, kind: "prompt", id, at: `2026-12-01T10:00:0${id.length}.000Z`, text: "x", queued: false, ...extra })
const wake = (id: string): Prompt => prompt(id, { source: "got6", noteKind: "wake" })
const reply = (id: string, text: string, extra: Record<string, unknown> = {}): Message => ({ ...base, kind: "reply", id, at: "2026-12-01T10:01:00.000Z", text, transcriptPath: "", ...extra }) as Message

test("the marker is matched trimmed and in any case, alone", () => {
  expect(QUIET_MARKER).toBe("(quiet)")
  expect(isQuietText("(quiet)")).toBe(true)
  expect(isQuietText("  (QUIET)\n")).toBe(true)
  expect(isQuietText("quiet")).toBe(false)
  expect(isQuietText("(quiet) all good")).toBe(false)
})

test("reaction emojis beside the marker keep it quiet, in any order and spacing; real words do not", () => {
  for (const text of ["✅ (quiet)", "(quiet) 👍", "✅(quiet)", "(quiet)", "👀\n\n(Quiet)✅", "✅\u{FE0F} (quiet)", "👍🏽 (quiet)"]) expect(isQuietText(text), text).toBe(true)
  for (const text of ["I reply with (quiet) when there is nothing new.", "✅ Done (quiet)", "🎉 (quiet)", "✅", "", "(quiet) (quiet)"]) expect(isQuietText(text), text).toBe(false)
})

test("the prompts a reply answers are those since the pane's previous reply", () => {
  const messages: Message[] = [prompt("a"), reply("r1", "ok"), wake("bb"), prompt("ccc", { paneId: "other" }), wake("dddd")]
  expect(promptsSinceReply(messages, "lead").map((one) => one.id)).toEqual(["bb", "dddd"])
  expect(promptsSinceReply([prompt("a")], "lead").map((one) => one.id)).toEqual(["a"])
})

test("a quiet reply is kept out of the owner's chat and the phone, never unread and never waits on the owner", () => {
  const quiet = reply("q1", "(quiet)", { quiet: true })
  const shown = reply("r1", "Done?")
  expect(isQuietReply(quiet)).toBe(true)
  expect(isQuietReply(shown)).toBe(false)
  expect(ownerMessages([quiet, shown]).map((one) => one.id)).toEqual(["r1"])
  expect(isUnreadMessage(quiet, null)).toBe(false)
  expect(isUnreadMessage(shown, null)).toBe(true)
  expect(waitsForYou(reply("q2", "(quiet)?", { quiet: true }), new Set())).toBe(false)
  expect(phoneMessages([quiet, shown], "w1").map((one) => one.id)).toEqual(["r1"])
  // Got6's own words to the lead stay off the phone; the owner's inside them show.
  const own = prompt("n1", { source: "got6", noteKind: "notice", text: "otherwise reply with just (quiet)" })
  const job = prompt("n2", { source: "got6", noteKind: "notice", text: "The owner said: ship it", ownerText: "ship it" })
  expect(phoneMessages([own, job], "w1").map((one) => one.text)).toEqual(["ship it"])
})

test("what the lead heard: the notes' text, without Got6's own instruction lines, capped", () => {
  const note = prompt("n1", { source: "got6", noteKind: "wake", text: "juno replied:\nFound the rounding bug.\nread_reply only if you need a full reply.\nTell the owner only what needs them; otherwise reply with just (quiet)" })
  const owner = prompt("o1", { text: "secret plans" })
  expect(quietHeard([note, owner])).toBe("juno replied:\nFound the rounding bug.")
  const long = prompt("n2", { source: "got6", noteKind: "notice", text: "x".repeat(HEARD_CHARS + 50) })
  expect(quietHeard([long])).toBe(`${"x".repeat(HEARD_CHARS)} [cut]`)
})

test("the latest for the owner skips quiet turns and their notes, but not a note still being answered", () => {
  const shown = reply("r1", "Done. Push it?")
  expect(latestForOwner([shown, wake("w1"), reply("q1", "(quiet)", { quiet: true })], "lead")).toBe("r1")
  expect(latestForOwner([shown, wake("w1"), reply("q1", "(quiet)", { quiet: true }), wake("w2")], "lead")).toBe("w2")
  expect(latestForOwner([shown, prompt("o1"), reply("q1", "(quiet)", { quiet: true })], "lead")).toBe("o1")
  expect(latestForOwner([shown], "other")).toBeUndefined()
})

test("a stored reply that is the marker alone is quiet even with the flag unset, whatever surrounds it", () => {
  for (const text of ["(quiet)", "  (Quiet)\n", "\n\n(QUIET) "]) {
    const stored = reply("u1", text)
    const shown = reply("r1", "Done.")
    expect(isQuietReply(stored)).toBe(true)
    expect(ownerMessages([stored, shown]).map((one) => one.id)).toEqual(["r1"])
    expect(isUnreadMessage(stored, null)).toBe(false)
    expect(phoneMessages([stored, shown], "w1").map((one) => one.id)).toEqual(["r1"])
    expect(latestForOwner([shown, stored], "lead")).toBe("r1")
  }
  expect(isQuietReply(reply("r2", "(quiet) done"))).toBe(false)
})
