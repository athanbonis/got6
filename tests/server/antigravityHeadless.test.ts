import { expect, test } from "vitest"
import { adapterFor, startKinds } from "../../src/server/engine/adapters.js"
import { AGY_ASK_REFUSED_NOTE, AGY_SIGN_IN_NOTE,agyHeadlessArgs, agyMergeArgs, agyModeArgs, agyReadOnlyArgs, agyToolCategory, agyUserLine, parseAgyErrorLine, readAgyLine } from "../../src/server/engine/antigravity/antigravityHeadless.js"
import { agyDefaultFile, agyEnvAuth, describeAgy, findAgy } from "../../src/server/engine/antigravity/antigravityProgram.js"
import { newRunState, stepRun, type HeadlessEvent, type RunOutput, type RunState } from "../../src/server/engine/headless.js"

const CONV = "9ec58bfd-4d67-4f5e-83a5-9d907e9c6b1f"
const line = (event: string, payload: unknown, extra: Record<string, unknown> = {}) => JSON.stringify({ event, ...extra, [event]: payload })

test("starts in stream-json both ways without -p, resumes by conversation id, never skips permissions", () => {
  expect(agyHeadlessArgs(null, ["--effort", "high"])).toEqual(["--input-format", "stream-json", "--output-format", "stream-json", "--disable-slash-commands", "--effort", "high"])
  expect(agyHeadlessArgs(CONV, [])).toEqual(["--input-format", "stream-json", "--output-format", "stream-json", "--disable-slash-commands", "--conversation", CONV])
  expect(() => agyHeadlessArgs("--dangerously-skip-permissions", [])).toThrow()
  expect(agyHeadlessArgs(null, []).join(" ")).not.toMatch(/dangerously|-p\b|--print/)
})

test("the space's permission mode maps to agy's modes; a read-only job is plan in the sandbox and wins", () => {
  expect(agyModeArgs("ask")).toEqual(["--mode", "default"])
  expect(agyModeArgs("edits")).toEqual(["--mode", "accept-edits"])
  expect(agyModeArgs("auto")).toEqual(["--mode", "auto"])
  expect(agyMergeArgs([...agyModeArgs("auto"), ...agyReadOnlyArgs(), "--add-dir", "/a"])).toEqual(["--mode", "plan", "--sandbox", "--add-dir", "/a"])
  expect(agyMergeArgs([...agyModeArgs("edits"), "--effort", "low"])).toEqual(["--mode", "accept-edits", "--effort", "low"])
  expect(agyMergeArgs(["--effort", "low"])).toEqual(["--mode", "default", "--effort", "low"])
})

test("a user line is one documented user event; newlines stay inside the JSON", () => {
  const text = agyUserLine("line one\nline two")
  expect(text.endsWith("\n")).toBe(true)
  expect(text.trim().includes("\n")).toBe(false)
  expect(JSON.parse(text)).toEqual({ event: "user", message: { content: "line one\nline two" } })
})

test("init gives the session; a result ends the turn with its response and its own usage", () => {
  expect(readAgyLine(line("init", { cwd: "/w", tools: ["run_command"], permission_mode: "request-review" }, { conversation_id: CONV })).events).toEqual([{ kind: "session", sessionId: CONV, model: null }])
  const conv = "c0ffee00-0000-4000-8000-000000000001"
  const first = readAgyLine(line("result", { conversation_id: conv, status: "SUCCESS", response: "apple\n", duration_seconds: 2, num_turns: 1, usage: { input_tokens: 100, output_tokens: 20 } }))
  expect(first.events).toEqual([expect.objectContaining({ kind: "turnEnd", sessionId: conv, ok: true, text: "apple\n", denied: [], costUsd: null })])
  expect(first.steps).toEqual([{ kind: "usage", ok: true, costUsd: null, inputTokens: 100, outputTokens: 20, durationMs: 2000 }])
  // Cumulative in one process: the second turn's own share.
  const second = readAgyLine(line("result", { conversation_id: conv, status: "SUCCESS", response: "pear", duration_seconds: 5, num_turns: 2, usage: { input_tokens: 250, output_tokens: 50 } }))
  expect(second.steps).toEqual([{ kind: "usage", ok: true, costUsd: null, inputTokens: 150, outputTokens: 30, durationMs: 3000 }])
  const ids = [first, second].map((read) => (read.events[0]?.kind === "turnEnd" ? read.events[0].replyId : null))
  expect(new Set(ids).size).toBe(2)
})

test("an ERROR result ends the turn not ok and logs its message", () => {
  const read = readAgyLine(line("result", { conversation_id: CONV, status: "ERROR", response: "", error: { type: "MODEL_ERROR", message: "No answer." }, usage: {} }))
  expect(read.events).toEqual([expect.objectContaining({ kind: "turnEnd", ok: false })])
  expect(read.steps[0]).toEqual({ kind: "error", text: "No answer." })
})

test("a tool step is logged once, when done, with its input and output; text deltas give no events", () => {
  const active = readAgyLine(line("step_update", { conversation_id: CONV, step_index: 3, state: "ACTIVE", step_type: "tool", tool_name: "run_command", tool_info: { name: "run_command", parameters: { CommandLine: "ls" } } }))
  expect(active).toEqual({ events: [], steps: [] })
  const done = readAgyLine(line("step_update", { conversation_id: CONV, step_index: 3, state: "DONE", step_type: "tool", tool_info: { name: "run_command", parameters: { CommandLine: "ls" }, output: "a.txt" } }))
  expect(done.steps).toEqual([
    { kind: "tool", toolUseId: `${CONV}:3`, name: "run_command", category: "command", input: JSON.stringify({ CommandLine: "ls" }, null, 2), helper: null },
    { kind: "result", toolUseId: `${CONV}:3`, output: "a.txt", error: false, helper: null },
  ])
  const failed = readAgyLine(line("step_update", { conversation_id: CONV, step_index: 4, state: "DONE", step_type: "tool", tool_info: { name: "view_file", error: { type: "NOT_FOUND", message: "No such file." } } }))
  expect(failed.steps[1]).toMatchObject({ kind: "result", output: "No such file.", error: true })
  expect(readAgyLine(line("step_update", { conversation_id: CONV, step_index: 5, state: "ACTIVE", step_type: "agent_response", text_delta: "hi" })).events).toEqual([])
  expect(readAgyLine(line("step_update", { conversation_id: CONV, step_index: 5, state: "DONE", step_type: "agent_response", usage: { input_tokens: 10, cache_read_tokens: 90, output_tokens: 5 } })).events).toEqual([{ kind: "context", inputTokens: 100, outputTokens: 5 }])
})

test("sub-agents show as helpers, done with the step that started them", () => {
  const read = readAgyLine(line("step_update", { conversation_id: CONV, step_index: 6, state: "ACTIVE", step_type: "tool", subagent_info: { subagents: [{ type_name: "researcher", role: "Check the beds", conversation_id: "sub-1" }] } }))
  expect(read.events).toEqual([{ kind: "helperStart", helperId: "sub-1", toolUseId: `${CONV}:6`, name: "Check the beds", background: false, type: "researcher" }])
  const done = readAgyLine(line("step_update", { conversation_id: CONV, step_index: 6, state: "DONE", step_type: "tool", tool_name: "invoke_subagent" }))
  expect(done.events).toContainEqual({ kind: "toolResults", toolUseIds: [`${CONV}:6`] })
})

test("malformed or unknown lines give nothing", () => {
  for (const raw of ["", "not json", "[]", "{}", JSON.stringify({ event: "init" }), line("init", {}, { conversation_id: "../bad id" }), line("nope", {}), line("result", "x")]) expect(readAgyLine(raw)).toEqual({ events: [], steps: [] })
})

test("stderr: a soft-denied tool becomes a denied call, a sign-in error a notice, the rest nothing", () => {
  expect(parseAgyErrorLine(`Permission required: tool "run_command" was soft-denied in headless mode.`)).toEqual([{ kind: "denied", toolUseId: expect.any(String), toolName: "run_command" }])
  expect(parseAgyErrorLine("Action denied for tool write_to_file")).toEqual([{ kind: "denied", toolUseId: expect.any(String), toolName: "write_to_file" }])
  expect(parseAgyErrorLine("needs approval")).toEqual([{ kind: "denied", toolUseId: expect.any(String), toolName: "a tool" }])
  expect(parseAgyErrorLine("Error: authentication required")).toEqual([{ kind: "notice", text: AGY_SIGN_IN_NOTE }])
  expect(parseAgyErrorLine(`Error: invalid value "default" for flag --mode: must be one of accept-edits, auto, plan`)).toEqual([{ kind: "notice", text: AGY_ASK_REFUSED_NOTE }])
  expect(parseAgyErrorLine("warning: auto mode is unsupported here; continuing in default mode")).toEqual([])
  expect(parseAgyErrorLine("warning: unknown event skipped")).toEqual([])
  expect(parseAgyErrorLine("   ")).toEqual([])
})

test("in a run, a denial says Blocked, needs you; a sign-in error is a note", () => {
  let state: RunState = newRunState()
  const out: RunOutput[] = []
  const feed = (events: HeadlessEvent[]) => {
    for (const event of events) {
      const next = stepRun(state, event)
      state = next.state
      out.push(...next.out)
    }
  }
  feed(parseAgyErrorLine(`tool "run_command" was soft-denied`))
  feed(readAgyLine(line("result", { conversation_id: CONV, status: "SUCCESS", response: "I could not run it." })).events)
  expect(out).toContainEqual({ kind: "note", text: expect.stringMatching(/^Blocked, needs you: a tool call \(run_command\)/) })
  expect(out.at(-1)).toEqual({ kind: "status", status: "blocked" })
  feed(parseAgyErrorLine("authentication required"))
  expect(out.at(-1)).toEqual({ kind: "note", text: AGY_SIGN_IN_NOTE })
})

test("tool categories come from the tool's name", () => {
  expect(agyToolCategory("run_command")).toBe("command")
  expect(agyToolCategory("view_file")).toBe("read")
  expect(agyToolCategory("write_to_file")).toBe("edit")
  expect(agyToolCategory("grep_search")).toBe("search")
  expect(agyToolCategory("search_web")).toBe("web")
  expect(agyToolCategory("something")).toBe("other")
})

test("agy is found on PATH or in its install folder; nothing else is run", () => {
  expect(agyDefaultFile({ LOCALAPPDATA: "C:\\Users\\me\\AppData\\Local" }, "win32", "C:\\Users\\me")).toBe("C:\\Users\\me\\AppData\\Local\\agy\\bin\\agy.exe")
  expect(agyDefaultFile({}, "win32", "C:\\Users\\me")).toBeNull()
  expect(agyDefaultFile({}, "linux", "/home/me")).toBe("/home/me/.local/bin/agy")
  expect(findAgy({ PATH: "" }, "linux", "/home/me", (file) => file === "/home/me/.local/bin/agy")).toEqual({ file: "/home/me/.local/bin/agy", prefix: [] })
  expect(findAgy({ PATH: "" }, "linux", "/home/me", () => false)).toBeNull()
})

test("the setup line: optional when missing, sign-in unknown unless the environment shows it", () => {
  expect(describeAgy(false, "win32", {})).toMatchObject({ ok: true, state: "missing", optional: true, command: "irm https://antigravity.google/cli/install.ps1 | iex" })
  expect(describeAgy(true, "linux", {})).toMatchObject({ ok: true, state: "ready", text: "agy found. Its sign-in can't be checked.", fix: "Run agy once in a terminal to sign in.", command: "agy" })
  expect(describeAgy(true, "linux", { AGY_ADC_AUTH: "true" })).toMatchObject({ ok: true, fix: null })
  expect(agyEnvAuth({ GEMINI_API_KEY: "" })).toBe(false)
})

test("the Antigravity kind: a worktree Got6 makes; no models, plan usage or permission prompts; claude can always start", () => {
  const adapter = adapterFor("antigravity")
  expect(adapter?.label).toBe("Antigravity")
  expect(adapter?.got6MakesWorktree).toBe(true)
  expect(adapter?.worktreeArgs?.("fixer")).toEqual([])
  expect(adapter?.worktreeBranch?.("fixer")).toBe("worktree-fixer")
  expect(adapter?.models).toBeUndefined()
  expect(adapter?.planUsage).toBeUndefined()
  expect(adapter?.headless?.permissions).toBeUndefined()
  expect(adapter?.efforts?.startArgs("max")).toEqual(["--effort", "max"])
  expect(startKinds()).toContain("claude")
})

test("a result's cache reads are kept on the usage step, as the turn's own share", () => {
  const conv = "c0ffee00-0000-4000-8000-000000000002"
  const first = readAgyLine(line("result", { conversation_id: conv, status: "SUCCESS", response: "a", duration_seconds: 1, usage: { input_tokens: 10, cache_read_tokens: 90, output_tokens: 5 } }))
  expect(first.steps).toEqual([{ kind: "usage", ok: true, costUsd: null, inputTokens: 10, outputTokens: 5, durationMs: 1000, cacheReadTokens: 90 }])
  const second = readAgyLine(line("result", { conversation_id: conv, status: "SUCCESS", response: "b", duration_seconds: 2, usage: { input_tokens: 20, cache_read_tokens: 190, output_tokens: 8 } }))
  expect(second.steps).toEqual([{ kind: "usage", ok: true, costUsd: null, inputTokens: 10, outputTokens: 3, durationMs: 1000, cacheReadTokens: 100 }])
})
