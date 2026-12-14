import { expect, test } from "vitest"
import { isOwnerPrompt, leadReactedIds, leadReactionChips, leadReactTarget } from "../../src/shared/leadReact.js"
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

test("chips per message in a fixed order; reacted ids", () => {
  const at = "2026-12-01T10:00:00.000Z"
  const reactions = [{ messageId: "a", emoji: "✅" as const, at }, { messageId: "a", emoji: "👍" as const, at }, { messageId: "b", emoji: "👀" as const, at }]
  expect(leadReactionChips(reactions, LEAD_REACTION_EMOJIS)).toEqual(new Map([["a", ["👍", "✅"]], ["b", ["👀"]]]))
  expect(leadReactedIds(reactions)).toEqual(new Set(["a", "b"]))
})
