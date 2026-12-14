import { expect, test } from "vitest"
import type { Message } from "../../src/shared/types.js"
import { ownerMessages } from "../../src/shared/got6Notes.js"
import { isQuietReply, isQuietReplyTo, isQuietText, promptsSinceReply, QUIET_MARKER } from "../../src/shared/quietReply.js"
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

test("quiet only when every prompt it answers is a wake, notice or question note", () => {
  expect(isQuietReplyTo("(quiet)", [wake("a")])).toBe(true)
  expect(isQuietReplyTo("(quiet)", [prompt("a", { source: "got6", noteKind: "notice" }), prompt("b", { source: "got6", noteKind: "question" })])).toBe(true)
  // The owner's own message, a held job with their words, or a card answer: never quiet.
  expect(isQuietReplyTo("(quiet)", [prompt("a")])).toBe(false)
  expect(isQuietReplyTo("(quiet)", [wake("a"), prompt("b")])).toBe(false)
  expect(isQuietReplyTo("(quiet)", [prompt("a"), wake("b")])).toBe(false)
  expect(isQuietReplyTo("(quiet)", [prompt("a", { source: "got6", noteKind: "held_job", ownerText: "Do it" })])).toBe(false)
  expect(isQuietReplyTo("(quiet)", [prompt("a", { source: "got6", noteKind: "answer" })])).toBe(false)
  expect(isQuietReplyTo("(quiet)", [])).toBe(false)
  expect(isQuietReplyTo("Alpha is done.", [wake("a")])).toBe(false)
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
})
