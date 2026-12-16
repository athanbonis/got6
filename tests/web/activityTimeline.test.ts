import { expect, test } from "vitest"
import type { ActivityEntry, ActivityStep } from "../../src/shared/activity.js"
import { inputSummary, isLongOutput, timelineOf, usageSummary } from "../../web/src/activityTimeline.js"

const at = "2026-11-27T10:00:00.000Z"
const entries = (...steps: ActivityStep[]): ActivityEntry[] => steps.map((step) => ({ at, step }))

test("a call and its result become one step with input and output", () => {
  const items = timelineOf(
    entries(
      { kind: "tool", toolUseId: "t1", name: "Bash", category: "command", input: JSON.stringify({ command: "pnpm test", timeout: 5 }, null, 2), helper: null },
      { kind: "tool", toolUseId: "t2", name: "Read", category: "read", input: JSON.stringify({ file_path: "a.ts" }), helper: "agent-1" },
      { kind: "result", toolUseId: "t1", output: "ok", error: false, helper: null },
      { kind: "result", toolUseId: "t2", output: "no such file", error: true, helper: "agent-1" },
      { kind: "result", toolUseId: "t9", output: "stray", error: false, helper: null },
    ),
  )
  expect(items.map(({ icon, title, summary, output, error, byHelper }) => ({ icon, title, summary, output, error, byHelper }))).toEqual([
    { icon: "command", title: "Bash", summary: "pnpm test", output: "ok", error: false, byHelper: false },
    { icon: "read", title: "Read", summary: "a.ts", output: "no such file", error: true, byHelper: true },
    { icon: "other", title: "Result", summary: "", output: "stray", error: false, byHelper: false },
  ])
})

test("helpers, Allow/Deny, errors and the turn's usage read plainly", () => {
  const items = timelineOf(
    entries(
      { kind: "helper", helperId: "h1", name: "Check the beds", running: true, summary: "" },
      { kind: "permission", toolName: "Bash", description: "rm -rf build", allowed: false, reason: "The user denied this in Got6." },
      { kind: "error", text: "Out of time" },
      { kind: "helper", helperId: "h1", name: "", running: false, summary: "All fine" },
      { kind: "usage", ok: true, costUsd: 0.0123, inputTokens: 32, outputTokens: 100, durationMs: 1200 },
    ),
  )
  expect(items.map(({ icon, title, summary, output }) => ({ icon, title, summary, output }))).toEqual([
    { icon: "helper", title: "Sub-agent started", summary: "Check the beds", output: null },
    { icon: "permission", title: "Denied Bash", summary: "rm -rf build", output: "The user denied this in Got6." },
    { icon: "error", title: "Error", summary: "Out of time", output: "Out of time" },
    { icon: "helper", title: "Sub-agent finished", summary: "", output: "All fine" },
    { icon: "usage", title: "Finished", summary: "$0.01 · 32 in / 100 out tokens · 1.2 s", output: null },
  ])
})

test("summaries: the naming field, else nothing; plain text is cut to one line", () => {
  expect(inputSummary('{"pattern":"TODO","path":"src"}')).toBe("TODO")
  expect(inputSummary('{"folder":"/work","query":"TODO"}')).toBe("TODO")
  expect(inputSummary('{"folder":"/work"}')).toBe("/work")
  expect(inputSummary('{"x":1}')).toBe("")
  expect(inputSummary("not json\nat all")).toBe("not json at all")
  expect(inputSummary(JSON.stringify({ command: "x".repeat(300) })).length).toBe(120)
  expect(usageSummary({ costUsd: 0.001, inputTokens: null, outputTokens: null, durationMs: null })).toBe("$0.0010")
  expect(usageSummary({ costUsd: null, inputTokens: null, outputTokens: null, durationMs: null })).toBe("")
})

test("long output starts folded", () => {
  expect(isLongOutput("short")).toBe(false)
  expect(isLongOutput(Array.from({ length: 13 }, () => "x").join("\n"))).toBe(true)
  expect(isLongOutput("x".repeat(1501))).toBe(true)
})
