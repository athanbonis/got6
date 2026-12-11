import { expect, test } from "vitest"
import { screenPage } from "../../src/server/messages/agentScreen.js"
import type { ActivityStep } from "../../src/shared/activity.js"
import type { Message } from "../../src/shared/types.js"

const at = (second: number): string => new Date(Date.UTC(2026, 10, 1, 0, 0, second)).toISOString()
const step = (second: number, input: string, turn = "t1"): string => JSON.stringify({ t: "step", turn, at: at(second), step: { kind: "tool", toolUseId: input, name: "Bash", category: "command", input, helper: null } satisfies ActivityStep })
const place = JSON.stringify({ t: "place", at: at(0), org: "o", repo: "r", branch: "b" })
const base = { workspaceId: "w1", paneId: "p1", agentName: "fixer", agentType: "claude" }
const prompt = (second: number, id: string, text: string): Message => ({ ...base, id, at: at(second), kind: "prompt", text, queued: false })
const reply = (second: number, id: string, text: string, extra: Partial<Extract<Message, { kind: "reply" }>> = {}): Message => ({ ...base, id, at: at(second), kind: "reply", text, transcriptPath: "", ...extra })

const LINES = [place, step(2, "ls"), step(3, "pwd"), JSON.stringify({ t: "turn", turn: "t1", at: at(4) }), step(11, "npm test", "t2"), "junk"]
const MESSAGES = [prompt(1, "q1", "look"), reply(5, "r1", "done", { replyTo: "q1", activity: "t1" }), prompt(10, "q2", "test it"), reply(12, "r2", "green", { replyTo: "q2", activity: "t2" })]
const LIMITS = { entries: 3, chars: 10_000 }

function texts(items: ReturnType<typeof screenPage>["items"]): string[] {
  return items.map((item) => (item.kind === "step" ? (item.step.kind === "tool" ? item.step.input : item.step.kind) : item.kind === "blocked" ? "blocked" : item.text))
}

test("the latest page is the newest items, prompts and replies between the steps, by time", () => {
  const page = screenPage(LINES, MESSAGES, { mode: "latest" }, LIMITS)
  expect(texts(page.items)).toEqual(["test it", "npm test", "green"])
  expect(page.end).toEqual({ log: 6, messages: 4 })
  expect(page.earlier).toBe(true)
  expect(page.later).toBe(false)
  const before = screenPage(LINES, MESSAGES, { mode: "before", cursor: page.start }, LIMITS)
  expect(texts(before.items)).toEqual(["ls", "pwd", "done"])
  const first = screenPage(LINES, MESSAGES, { mode: "before", cursor: before.start }, LIMITS)
  expect(texts(first.items)).toEqual(["look"])
  expect(first.earlier).toBe(false)
  expect(first.start).toEqual({ log: 0, messages: 0 })
})

test("after a cursor: only what came since, so a poll never repeats or skips an item", () => {
  const all = screenPage(LINES, MESSAGES, { mode: "after", cursor: { log: 0, messages: 0 } }, { entries: 100, chars: 10_000 })
  expect(texts(all.items)).toEqual(["look", "ls", "pwd", "done", "test it", "npm test", "green"])
  expect(all.later).toBe(false)
  const grown = [...LINES, step(13, "git push", "t3")]
  const more = screenPage(grown, [...MESSAGES, prompt(13, "q3", "push")], { mode: "after", cursor: all.end }, LIMITS)
  expect(texts(more.items)).toEqual(["push", "git push"])
  const short = screenPage(LINES, MESSAGES, { mode: "after", cursor: { log: 0, messages: 0 } }, LIMITS)
  expect(short.later).toBe(true)
  expect(new Set([...short.items, ...screenPage(LINES, MESSAGES, { mode: "after", cursor: short.end }, { entries: 100, chars: 10_000 }).items].map((item) => item.key)).size).toBe(7)
})

test("opened from a reply: starts at the prompt it answered", () => {
  const page = screenPage(LINES, MESSAGES, { mode: "message", id: "r2" }, LIMITS)
  expect(texts(page.items)).toEqual(["test it", "npm test", "green"])
  expect(page.earlier).toBe(true)
  const noPrompt = screenPage(LINES, [MESSAGES[0], reply(5, "r1", "done", { activity: "t1" })], { mode: "message", id: "r1" }, LIMITS)
  expect(texts(noPrompt.items)[0]).toBe("ls")
  expect(texts(screenPage(LINES, MESSAGES, { mode: "message", id: "nope" }, LIMITS).items)).toEqual(["test it", "npm test", "green"])
})

test("hidden characters in tool input show as code points; nothing at all is an empty page", () => {
  const lines = [step(1, "rm ‮fdp.exe")]
  const page = screenPage(lines, [], { mode: "latest" }, LIMITS)
  expect(texts(page.items)).toEqual(["rm [U+202E]fdp.exe"])
  expect(screenPage([], [], { mode: "latest" }, LIMITS)).toEqual({ items: [], start: { log: 0, messages: 0 }, end: { log: 0, messages: 0 }, earlier: false, later: false })
})

test("a cursor past the end is held to it", () => {
  const page = screenPage(LINES, MESSAGES, { mode: "after", cursor: { log: 999, messages: 999 } }, LIMITS)
  expect(page.items).toEqual([])
  expect(page.end).toEqual({ log: 6, messages: 4 })
})
