import { expect, test } from "vitest"
import type { ActivityStep } from "../../src/shared/activity.js"
import type { ScreenItem, ScreenPage } from "../../src/shared/screen.js"
import type { Agent } from "../../src/shared/types.js"
import { foldOutput, isAtBottom, mergeScreen, screenLines, screenStatus } from "../../web/src/screenView.js"

const at = "2026-11-29T10:00:00.000Z"
let n = 0
const step = (value: ActivityStep): ScreenItem => ({ key: `l${n++}`, kind: "step", at, step: value })

test("each item becomes a compact terminal line", () => {
  const lines = screenLines([
    { key: "m1", kind: "prompt", at, id: "q1", text: "run the tests" },
    step({ kind: "tool", toolUseId: "t1", name: "Bash", category: "command", input: JSON.stringify({ command: "npm test" }), helper: null }),
    step({ kind: "helper", helperId: "h1", name: "Find slow queries", running: true, summary: "" }),
    step({ kind: "tool", toolUseId: "t2", name: "Grep", category: "search", input: JSON.stringify({ pattern: "SELECT" }), helper: "h1" }),
    step({ kind: "result", toolUseId: "t2", output: "db.ts:3", error: false, helper: "h1" }),
    step({ kind: "result", toolUseId: "t1", output: "1 failed", error: true, helper: null }),
    step({ kind: "permission", toolName: "Bash", description: "rm -rf build", allowed: false, reason: "Not now" }),
    step({ kind: "error", text: "rate limited" }),
    step({ kind: "usage", ok: true, costUsd: 0.5, inputTokens: 10, outputTokens: 2, durationMs: 1500 }),
    { key: "m2", kind: "reply", at, id: "r1", text: "One test fails." },
    { key: "m3", kind: "blocked", at, id: "b1" },
  ])
  expect(lines.map(({ tone, text, indent, output, error }) => ({ tone, text, indent, output, error }))).toEqual([
    { tone: "prompt", text: "> run the tests", indent: 0, output: null, error: false },
    { tone: "tool", text: "● Bash  npm test", indent: 0, output: "1 failed", error: true },
    { tone: "helper", text: '↳ sub-agent "Find slow queries"', indent: 0, output: null, error: false },
    { tone: "tool", text: "● Grep  SELECT", indent: 1, output: "db.ts:3", error: false },
    { tone: "error", text: "✗ Denied Bash  rm -rf build", indent: 0, output: "Not now", error: true },
    { tone: "error", text: "✗ rate limited", indent: 0, output: null, error: true },
    { tone: "note", text: "─ Finished · $0.50 · 10 in / 2 out tokens · 1.5 s", indent: 0, output: null, error: false },
    { tone: "text", text: "One test fails.", indent: 0, output: null, error: false },
    { tone: "error", text: "! Waiting for you", indent: 0, output: null, error: true },
  ])
  expect(lines[7].replyId).toBe("r1")
})

test("long output folds to its first lines", () => {
  expect(foldOutput("a\nb")).toEqual({ head: "a\nb", folded: false, hiddenLines: 0 })
  const long = Array.from({ length: 20 }, (_, index) => `line ${index}`).join("\n")
  expect(foldOutput(long)).toEqual({ head: "line 0\nline 1\nline 2\nline 3", folded: true, hiddenLines: 16 })
  const wide = foldOutput("x".repeat(3000))
  expect(wide.folded).toBe(true)
  expect(wide.head.length).toBeLessThan(3000)
})

test("auto-scroll follows only while the view is at the bottom", () => {
  expect(isAtBottom({ scrollTop: 600, clientHeight: 400, scrollHeight: 1000 })).toBe(true)
  expect(isAtBottom({ scrollTop: 580, clientHeight: 400, scrollHeight: 1000 })).toBe(true)
  expect(isAtBottom({ scrollTop: 300, clientHeight: 400, scrollHeight: 1000 })).toBe(false)
})

const page = (keys: string[], start: number, end: number, more: Partial<ScreenPage> = {}): ScreenPage => ({
  items: keys.map((key) => ({ key, kind: "blocked", at, id: key })),
  start: { log: start, messages: 0 },
  end: { log: end, messages: 0 },
  earlier: false,
  later: false,
  ...more,
})

test("pages join on their cursors; a stale page is dropped", () => {
  const first = mergeScreen(null, page(["a", "b"], 2, 4, { earlier: true }), "newer")
  const newer = mergeScreen(first, page(["c"], 4, 5), "newer")
  expect(newer.items.map((item) => item.key)).toEqual(["a", "b", "c"])
  expect(newer.end).toEqual({ log: 5, messages: 0 })
  expect(mergeScreen(newer, page(["x"], 4, 5), "newer")).toBe(newer)
  const older = mergeScreen(newer, page(["z"], 0, 2), "older")
  expect(older.items.map((item) => item.key)).toEqual(["z", "a", "b", "c"])
  expect(older.earlier).toBe(false)
  expect(mergeScreen(older, page(["y"], 0, 1), "older")).toBe(older)
})

const agent = (more: Partial<Agent>): Agent => ({
  paneId: "p1", tabId: "t1", workspaceId: "w1", name: "fixer", agentType: "claude", status: "working", sessionId: null, cwd: "", managed: true, gone: false, subagents: [], usage: null, delegate: false, model: "Opus", avatar: null, ...more,
})

test("the status line: state, model and context", () => {
  expect(screenStatus(agent({ usage: { contextPercent: 42.4, contextSize: null, contextCompactAt: null, at: 0 } }), false)).toBe("working · Opus · context 42%")
  expect(screenStatus(agent({ status: "idle", model: null }), true)).toBe("waiting on you")
  expect(screenStatus(agent({ status: "blocked" }), false)).toBe("waiting on you · Opus")
  expect(screenStatus(agent({ gone: true }), false)).toBe("ended · Opus")
  expect(screenStatus(undefined, false)).toBe("ended")
})
