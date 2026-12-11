import { readFileSync } from "node:fs"
import { expect, test } from "vitest"
import { MAX_ACTIVITY_TEXT } from "../../src/shared/activity.js"
import { claudeToolCategory, parseClaudeLine, readClaudeLine } from "../../src/server/engine/claude/claudeHeadless.js"

const FIXTURE = readFileSync(new URL("../fixtures/claude-stream.jsonl", import.meta.url), "utf8").split("\n").filter((line) => line !== "")

const line = (value: unknown) => JSON.stringify(value)

test("the events stay what parseLine gives; the steps come alongside", () => {
  for (const raw of FIXTURE) expect(readClaudeLine(raw).events).toEqual(parseClaudeLine(raw))
})

test("a recorded turn's steps: the tool call with its whole input, its result, and the turn's usage", () => {
  expect(FIXTURE.flatMap((raw) => readClaudeLine(raw).steps)).toEqual([
    { kind: "tool", toolUseId: "tool-1", name: "Read", category: "read", input: JSON.stringify({ file_path: "beds.txt" }, null, 2), helper: null },
    { kind: "result", toolUseId: "tool-1", output: "tomatoes, beans", error: false, helper: null },
    { kind: "usage", ok: true, costUsd: 0.0123, inputTokens: 32, outputTokens: 100, durationMs: 1200 },
  ])
})

test("a helper's calls and results carry the helper's starting call", () => {
  const call = line({ type: "assistant", parent_tool_use_id: "agent-1", message: { content: [{ type: "tool_use", id: "t2", name: "Grep", input: { pattern: "x" } }] } })
  const result = line({ type: "user", parent_tool_use_id: "agent-1", message: { content: [{ type: "tool_result", tool_use_id: "t2", content: [{ type: "text", text: "a" }, { type: "image" }, { type: "text", text: "b" }], is_error: true }] } })
  expect(readClaudeLine(call).steps).toEqual([{ kind: "tool", toolUseId: "t2", name: "Grep", category: "search", input: '{\n  "pattern": "x"\n}', helper: "agent-1" }])
  expect(readClaudeLine(result).steps).toEqual([{ kind: "result", toolUseId: "t2", output: "a\n[image]\nb", error: true, helper: "agent-1" }])
})

test("long input and output are cut per item and say how much", () => {
  const big = "x".repeat(MAX_ACTIVITY_TEXT + 10)
  const [step] = readClaudeLine(line({ type: "user", parent_tool_use_id: null, message: { content: [{ type: "tool_result", tool_use_id: "t1", content: big }] } })).steps
  expect(step).toMatchObject({ kind: "result" })
  const output = step?.kind === "result" ? step.output : ""
  expect(output.endsWith("\n[cut: 10 characters]")).toBe(true)
  expect(output.length).toBeLessThan(MAX_ACTIVITY_TEXT + 40)
})

test("helpers start and end, with what they do and their summary", () => {
  const started = line({ type: "system", subtype: "task_started", task_id: "task-1", tool_use_id: "agent-1", description: "Check the beds", task_type: "local_agent" })
  const done = line({ type: "system", subtype: "task_notification", task_id: "task-1", status: "completed", summary: "All fine" })
  const updated = line({ type: "system", subtype: "task_updated", task_id: "task-1", patch: { status: "failed" } })
  const ambient = line({ type: "system", subtype: "task_started", task_id: "task-2", task_type: "local_agent", ambient: true })
  expect(readClaudeLine(started).steps).toEqual([{ kind: "helper", helperId: "task-1", name: "Check the beds", running: true, summary: "" }])
  expect(readClaudeLine(done).steps).toEqual([{ kind: "helper", helperId: "task-1", name: "", running: false, summary: "All fine" }])
  expect(readClaudeLine(updated).steps).toEqual([{ kind: "helper", helperId: "task-1", name: "", running: false, summary: "failed" }])
  expect(readClaudeLine(ambient).steps).toEqual([])
})

test("errors: a denied call and a failed turn", () => {
  expect(readClaudeLine(line({ type: "system", subtype: "permission_denied", tool_use_id: "t1", tool_name: "Bash" })).steps).toEqual([{ kind: "error", text: "Not allowed: Bash" }])
  const failed = line({ type: "result", subtype: "error_during_execution", is_error: true, errors: ["Out of time", 7], total_cost_usd: 0.5 })
  expect(readClaudeLine(failed).steps).toEqual([
    { kind: "error", text: "Out of time" },
    { kind: "usage", ok: false, costUsd: 0.5, inputTokens: null, outputTokens: null, durationMs: null },
  ])
})

test("junk and odd shapes give no steps", () => {
  for (const raw of ["", "{", "null", "[]", line({ type: "assistant", message: { content: "text" } }), line({ type: "assistant", message: { content: [{ type: "tool_use", name: 5 }] } }), line({ type: "user", message: { content: [{ type: "tool_result" }] } })]) {
    expect(readClaudeLine(raw).steps).toEqual([])
  }
})

test("tools are grouped by what they do", () => {
  expect(["Bash", "PowerShell", "Read", "Edit", "MultiEdit", "Write", "NotebookEdit", "Grep", "Glob", "WebFetch", "WebSearch", "Agent", "Task", "mcp__x__y"].map(claudeToolCategory)).toEqual([
    "command",
    "command",
    "read",
    "edit",
    "edit",
    "edit",
    "edit",
    "search",
    "search",
    "web",
    "web",
    "helper",
    "helper",
    "other",
  ])
})

test("the usage step keeps cache reads and writes when the result gives them, and leaves them out when it does not", () => {
  const withCache = line({ type: "result", subtype: "success", is_error: false, duration_ms: 5, total_cost_usd: 0, usage: { input_tokens: 3, output_tokens: 4, cache_read_input_tokens: 5000, cache_creation_input_tokens: 700 } })
  expect(readClaudeLine(withCache).steps).toEqual([{ kind: "usage", ok: true, costUsd: 0, inputTokens: 3, outputTokens: 4, durationMs: 5, cacheReadTokens: 5000, cacheWriteTokens: 700 }])
  const without = line({ type: "result", subtype: "success", is_error: false, duration_ms: 5, total_cost_usd: 0, usage: { input_tokens: 3, output_tokens: 4 } })
  expect(readClaudeLine(without).steps).toEqual([{ kind: "usage", ok: true, costUsd: 0, inputTokens: 3, outputTokens: 4, durationMs: 5 }])
})
