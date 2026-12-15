import { expect, test } from "vitest"
import { GO_AHEAD_TEXT, goAheadPromptIds, goAheadText } from "../../src/shared/goAhead.js"
import type { Message } from "../../src/shared/types.js"

const base = { paneId: "w1:p1", workspaceId: "w1", agentName: "alpha", agentType: "claude", at: "2026-01-01T10:00:00Z" }
const reply = (id: string, text: string): Extract<Message, { kind: "reply" }> => ({ ...base, id, kind: "reply", text, transcriptPath: "" })
const prompt = (id: string, text: string, replyTo?: string): Message => ({ ...base, id, kind: "prompt", text, queued: false, ...(replyTo === undefined ? {} : { replyTo }) })

test("the 👍 text is plain for one question and notes the ambiguity for several", () => {
  expect(goAheadText("Merge it?")).toBe(GO_AHEAD_TEXT)
  expect(goAheadText("Done.")).toBe(GO_AHEAD_TEXT)
  expect(goAheadText("Merge it?\nOr wait?")).toBe("Yes, go ahead. It asked more than one question, so the 👍 may be ambiguous; ask if unsure.")
})

test("the chat derives a 👍 from the go-ahead prompt instead of a bubble", () => {
  const one = reply("r1", "Merge it?")
  const two = reply("r2", "Merge it? Or wait?\nWhich branch?")
  const messages = [one, prompt("p1", GO_AHEAD_TEXT, "r1"), two, prompt("p2", goAheadText(two.text), "r2")]
  expect(goAheadPromptIds(messages, () => true)).toEqual(new Set(["p1", "p2"]))
})

test("a typed message, or one without a 👍 on its target, stays a bubble", () => {
  const one = reply("r1", "Merge it?")
  const messages = [one, prompt("p1", GO_AHEAD_TEXT, "r1"), prompt("p2", "Yes, go ahead, but skip tests", "r1"), prompt("p3", GO_AHEAD_TEXT)]
  expect(goAheadPromptIds(messages, () => false)).toEqual(new Set())
  expect(goAheadPromptIds(messages, () => true)).toEqual(new Set(["p1"]))
})
