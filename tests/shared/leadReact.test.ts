import { expect, test } from "vitest"
import { isOwnerPrompt, leadAnsweredIds, leadReactionChips, leadReactTarget } from "../../src/shared/leadReact.js"
import { LEAD_REACTION_EMOJIS, type Message } from "../../src/shared/types.js"

type Prompt = Extract<Message, { kind: "prompt" }>

const base = { workspaceId: "w1", paneId: "lead", agentName: "Boss", agentType: "claude" }
const prompt = (id: string, extra: Partial<Prompt> = {}): Prompt => ({ ...base, kind: "prompt", id, at: "2026-12-01T10:00:00.000Z", text: "x", queued: false, ...extra })
const reply = (id: string): Message => ({ ...base, kind: "reply", id, at: "2026-12-01T10:01:00.000Z", text: "ok", transcriptPath: "" })

test("only what the owner typed counts as theirs", () => {
  expect(isOwnerPrompt(prompt("a"))).toBe(true)
  expect(isOwnerPrompt(prompt("a", { source: "got6", noteKind: "wake" }))).toBe(false)
  expect(isOwnerPrompt(prompt("a", { lead: "Boss" }))).toBe(false)
  expect(isOwnerPrompt(prompt("a", { system: true }))).toBe(false)
  expect(isOwnerPrompt(prompt("a", { command: true }))).toBe(false)
  expect(isOwnerPrompt(prompt("a", { watchdog: true }))).toBe(false)
  expect(isOwnerPrompt(reply("a"))).toBe(false)
})

test("the lead reacts to the owner's latest message in its own pane, never a note or a Talk message", () => {
  const messages = [prompt("a"), reply("r"), prompt("b"), prompt("c", { source: "got6", noteKind: "wake" }), prompt("d", { paneId: "other" })]
  expect(leadReactTarget(messages, "lead")).toMatchObject({ ok: true, message: { id: "b" } })
  expect(leadReactTarget([prompt("t", { talk: true })], "lead").ok).toBe(false)
  expect(leadReactTarget([reply("r")], "lead").ok).toBe(false)
})

test("chips per message in a fixed order; 👀 alone is not an answer", () => {
  const at = "2026-12-01T10:00:00.000Z"
  const reactions = [{ messageId: "a", emoji: "✅" as const, at }, { messageId: "a", emoji: "👍" as const, at }, { messageId: "b", emoji: "👀" as const, at }]
  expect(leadReactionChips(reactions, LEAD_REACTION_EMOJIS)).toEqual(new Map([["a", ["👍", "✅"]], ["b", ["👀"]]]))
  expect(leadAnsweredIds(reactions)).toEqual(new Set(["a"]))
})

test("back picks an earlier message with no shown reply after it; a quiet reply does not count", () => {
  const quiet: Message = { ...base, kind: "reply", id: "q", at: "2026-12-01T10:01:00.000Z", text: "(quiet)", transcriptPath: "", quiet: true }
  const messages = [prompt("a"), reply("r"), prompt("b"), quiet, prompt("c")]
  expect(leadReactTarget(messages, "lead", 1)).toMatchObject({ ok: true, message: { id: "b" } })
  expect(leadReactTarget(messages, "lead", 2)).toMatchObject({ ok: false, error: expect.stringContaining("2 unanswered messages") })
})

test("a message still waiting for its turn is not the one the lead means", () => {
  const waiting = prompt("b", { queued: true, pickup: true })
  expect(leadReactTarget([prompt("a"), waiting], "lead")).toMatchObject({ ok: true, message: { id: "a" } })
  expect(leadReactTarget([prompt("a"), { ...waiting, taken: true }], "lead")).toMatchObject({ ok: true, message: { id: "b" } })
  expect(leadReactTarget([prompt("a"), prompt("b", { queued: true })], "lead")).toMatchObject({ ok: true, message: { id: "b" } })
})
