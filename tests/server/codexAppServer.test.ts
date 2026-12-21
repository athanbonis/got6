import { mkdir, rm, writeFile } from "node:fs/promises"
import path from "node:path"
import { expect, test } from "vitest"
import { approvalAnswer, approvalAsk, CODEX_HEADLESS, CODEX_SIGN_IN_NOTE, codexEnvPolicy, codexErrorKind, CODEX_MODES, codexArgs, reviewerProblem, CODEX_LOST_CONTEXT_NOTE, codexInputText, codexIntegrationArgs, codexMcpArgs, codexMergeArgs, codexModeArgs, turnSandbox, createCodexSession, UNKNOWN_REQUEST_NOTE } from "../../src/server/engine/codex/codexAppServer.js"
import { adapterFor } from "../../src/server/engine/adapters.js"
import { codexGot6Command, codexIsRawCommand, readCodexCommands } from "../../src/server/engine/codex/codexCommands.js"
import { codexLimitReached, codexLimits, readCodexSignedIn } from "../../src/server/engine/codex/codexPlanUsage.js"
import type { HeadlessAgent, HeadlessIo, HeadlessLine } from "../../src/server/engine/headless.js"
import type { PermissionMode } from "../../src/shared/permissionMode.js"
import { tempDir } from "./tempDir.js"

// Lines below follow the shapes in codex-rs/app-server-protocol/src/protocol/v2 and the app-server docs.

const TURN_SANDBOX = { type: "workspaceWrite", writableRoots: [], networkAccess: false, excludeTmpdirEnvVar: true, excludeSlashTmp: true }
const OWN_ENV = { "shell_environment_policy.exclude": ["GOT6_*"] }

function session(resumeId: string | null = null, mode: PermissionMode | null = null, configReply: Record<string, unknown> = { result: { config: {} } }) {
  const stopped: string[] = []
  const written: Record<string, unknown>[] = []
  const emitted: HeadlessLine[] = []
  const asks: { resolve: (value: { allow: boolean; reason: string }) => void; description: string; toolName: string }[] = []
  const io: HeadlessIo = {
    write: (text) => {
      expect(text.endsWith("\n")).toBe(true)
      written.push(JSON.parse(text))
      return true
    },
    ask: (ask) => new Promise((resolve) => asks.push({ resolve, ...ask })),
    emit: (line) => void emitted.push(line),
    stop: (note) => void stopped.push(note),
  }
  const codex = createCodexSession({ resumeId, cwd: "/work/garden", mode, readOnly: false }, io)
  // Codex is asked for the owner's config once, after initialize; the helper answers it like app-server does.
  let asked = false
  const read = (value: unknown): HeadlessLine => {
    const line = codex.readLine(JSON.stringify(value))
    const ask = written.find((message) => message.method === "config/read")
    if (asked || ask === undefined) return line
    asked = true
    const next = codex.readLine(JSON.stringify({ id: ask.id, ...configReply }))
    return { events: [...line.events, ...next.events], steps: [...line.steps, ...next.steps] }
  }
  return { codex, written, emitted, asks, read, stopped }
}

// Answers the handshake the way app-server does.
function ready(env: ReturnType<typeof session>, thread = "thr_123") {
  env.read({ id: 1, result: { userAgent: "codex/0" } })
  return env.read({ id: 2, result: { thread: { id: thread }, model: "gpt-6.2-sol", modelProvider: "openai" } })
}

test("the session opens with initialize, then initialized and thread/start in the agent's folder; no jsonrpc field", () => {
  const env = session()
  expect(env.written).toEqual([{ method: "initialize", id: 1, params: { clientInfo: { name: "got6", title: "Got6", version: "1.0.0" } } }])
  expect(ready(env)).toEqual({ events: [{ kind: "session", sessionId: "thr_123", model: "gpt-6.2-sol" }], steps: [] })
  expect(env.written.slice(1)).toEqual([{ method: "initialized", params: {} }, { method: "config/read", id: 1_000_000, params: { includeLayers: false, cwd: "/work/garden" } }, { method: "thread/start", id: 2, params: { cwd: "/work/garden", approvalsReviewer: "user", config: OWN_ENV } }, { method: "account/rateLimits/read", id: 1_000_001 }])
})

test("a resumed session asks for its thread", () => {
  const env = session("thr_9")
  env.read({ id: 1, result: {} })
  expect(env.written.at(-1)).toEqual({ method: "thread/resume", id: 2, params: { threadId: "thr_9", cwd: "/work/garden", approvalsReviewer: "user", config: OWN_ENV } })
})

test("a message sent early waits for the thread; one sent during a turn waits for its end; each goes once", () => {
  const env = session()
  expect(env.codex.send("first")).toBe(true)
  expect(env.written).toHaveLength(1)
  ready(env)
  expect(env.written.at(-1)).toEqual({ method: "turn/start", id: 3, params: { threadId: "thr_123", input: [{ type: "text", text: "first" }], approvalsReviewer: "user" } })
  expect(env.codex.send("second")).toBe(true)
  expect(env.written.filter((message) => message.method === "turn/start")).toHaveLength(1)
  env.read({ id: 3, result: { turn: { id: "turn_1", status: "inProgress", items: [] } } })
  env.read({ method: "turn/completed", params: { threadId: "thr_123", turn: { id: "turn_1", status: "completed", items: [], error: null } } })
  const starts = env.written.filter((message) => message.method === "turn/start")
  expect(starts.map((message) => (message.params as { input: { text: string }[] }).input[0].text)).toEqual(["first", "second"])
})

test("a turn's items become text, tool steps and one reply with usage", () => {
  const env = session()
  ready(env)
  env.codex.send("list files")
  env.read({ id: 3, result: { turn: { id: "turn_1" } } })
  expect(env.read({ method: "item/started", params: { threadId: "thr_123", turnId: "turn_1", item: { type: "commandExecution", id: "cmd_1", command: "ls", cwd: "/work/garden", status: "inProgress", commandActions: [] } } })).toEqual({
    events: [],
    steps: [{ kind: "tool", toolUseId: "cmd_1", name: "Command", category: "command", input: "ls", helper: null }],
  })
  expect(env.read({ method: "item/completed", params: { threadId: "thr_123", turnId: "turn_1", item: { type: "commandExecution", id: "cmd_1", command: "ls", status: "failed", aggregatedOutput: "nope", exitCode: 2 } } }).steps).toEqual([
    { kind: "result", toolUseId: "cmd_1", output: "nope", error: true, helper: null },
  ])
  expect(env.read({ method: "item/agentMessage/delta", params: { threadId: "thr_123", turnId: "turn_1", itemId: "msg_1", delta: "Two" } })).toEqual({ events: [], steps: [] })
  expect(env.read({ method: "item/completed", params: { threadId: "thr_123", turnId: "turn_1", item: { type: "agentMessage", id: "msg_1", text: "Two files.", phase: "final_answer" } } }).events).toEqual([{ kind: "text", text: "Two files." }])
  const usage = env.read({ method: "thread/tokenUsage/updated", params: { threadId: "thr_123", turnId: "turn_1", tokenUsage: { total: {}, last: { inputTokens: 3000, cachedInputTokens: 2000, outputTokens: 40, reasoningOutputTokens: 10, totalTokens: 3040 }, modelContextWindow: 272000 } } })
  expect(usage.events).toEqual([{ kind: "context", inputTokens: 3000, outputTokens: 40 }, { kind: "contextLive", tokens: 3040, windowSize: 272000, compactAt: 244800 }])
  const end = env.read({ method: "turn/completed", params: { threadId: "thr_123", turn: { id: "turn_1", status: "completed", items: [], error: null, durationMs: 900 } } })
  expect(end.events).toEqual([{ kind: "turnEnd", replyId: expect.stringMatching(/^thr_123:turn_1:/), sessionId: "thr_123", ok: true, text: "Two files.", denied: [], costUsd: null, spentTokens: 0, contextWindows: { "gpt-6.2-sol": 272000 } }])
  expect(end.steps).toEqual([{ kind: "usage", ok: true, costUsd: null, inputTokens: 1000, outputTokens: 40, durationMs: 900, cacheReadTokens: 2000 }])
})

test("a failed turn ends with its error and no reply text", () => {
  const env = session()
  ready(env)
  env.codex.send("go")
  const end = env.read({ method: "turn/completed", params: { threadId: "thr_123", turn: { id: "turn_1", status: "failed", items: [], error: { message: "usage limit reached" } } } })
  expect(end.events[0]).toMatchObject({ kind: "turnEnd", ok: false, text: null })
  expect(end.steps[0]).toEqual({ kind: "error", text: "usage limit reached" })
})

test("a thread that cannot start refuses later messages, so nothing is quietly dropped", () => {
  const env = session("thr_gone")
  env.read({ id: 1, result: {} })
  const out = env.read({ id: 2, error: { code: -32603, message: "disk error" } })
  expect(out.events[0]).toMatchObject({ kind: "turnEnd", ok: false })
  expect(out.steps[0]).toEqual({ kind: "error", text: "Codex could not resume the thread: disk error" })
  expect(env.codex.send("hello")).toBe(false)
})

test("a gone thread starts a fresh one and says so in the chat, once; the waiting message goes once, to the new thread", () => {
  const env = session("thr_gone")
  env.codex.send("hello")
  env.read({ id: 1, result: {} })
  const lost = env.read({ id: 2, error: { code: -32600, message: "no rollout found for thread id thr_gone" } })
  expect(lost.events).toEqual([{ kind: "notice", text: CODEX_LOST_CONTEXT_NOTE }])
  expect(lost.steps).toEqual([{ kind: "error", text: "Codex lost its earlier context." }])
  expect(env.written.at(-1)).toEqual({ method: "thread/start", id: 3, params: { cwd: "/work/garden", approvalsReviewer: "user", config: OWN_ENV } })
  expect(env.written.some((message) => message.method === "turn/start")).toBe(false)
  const fresh = env.read({ id: 3, result: { thread: { id: "thr_new" }, model: "m" } })
  expect(fresh.events).toEqual([{ kind: "session", sessionId: "thr_new", model: "m" }])
  expect(env.written.filter((message) => message.method === "turn/start")).toEqual([{ method: "turn/start", id: 4, params: { threadId: "thr_new", input: [{ type: "text", text: "hello" }], approvalsReviewer: "user" } }])
})

test("when the fresh start fails too, the run ends with the reason and no second restart", () => {
  const env = session("thr_gone")
  env.read({ id: 1, result: {} })
  env.read({ id: 2, error: { code: -32600, message: "no rollout found for thread id thr_gone" } })
  const out = env.read({ id: 3, error: { code: -32600, message: "no rollout found" } })
  expect(out.steps).toEqual([{ kind: "error", text: "Codex could not resume the thread: no rollout found" }])
  expect(env.written.filter((message) => message.method === "thread/start")).toHaveLength(1)
  expect(env.codex.send("hello")).toBe(false)
})

test("another thread's turn end (a sub-agent) never ends the agent's own turn", () => {
  const env = session()
  ready(env)
  env.codex.send("go")
  expect(env.read({ method: "turn/completed", params: { threadId: "sub-1", turn: { id: "t", status: "completed" } } })).toEqual({ events: [], steps: [] })
  expect(env.read({ method: "item/completed", params: { threadId: "sub-1", turnId: "t", item: { type: "agentMessage", id: "m", text: "helper text" } } })).toEqual({ events: [], steps: [] })
})

test("spawned sub-agents start as helpers named by their prompt and end by their state or with the turn", () => {
  const env = session()
  ready(env)
  env.codex.send("go")
  const spawn = env.read({ method: "item/completed", params: { threadId: "thr_123", turnId: "turn_1", item: { type: "collabAgentToolCall", id: "c1", tool: "spawnAgent", status: "completed", senderThreadId: "thr_123", receiverThreadIds: ["sub-1", "sub-2"], prompt: "Check the tests", agentsStates: {} } } })
  expect(spawn.events).toEqual([
    { kind: "helperStart", helperId: "sub-1", toolUseId: "c1", name: "Check the tests", background: true },
    { kind: "helperStart", helperId: "sub-2", toolUseId: "c1", name: "Check the tests", background: true },
  ])
  const wait = env.read({ method: "item/completed", params: { threadId: "thr_123", turnId: "turn_1", item: { type: "collabAgentToolCall", id: "c2", tool: "wait", status: "completed", senderThreadId: "thr_123", receiverThreadIds: ["sub-1"], agentsStates: { "sub-1": { status: "completed", message: "All green" } } } } })
  expect(wait.events).toEqual([{ kind: "helperUpdate", helperId: "sub-1", background: null, ended: true }])
  expect(wait.steps).toEqual([{ kind: "helper", helperId: "sub-1", name: "", running: false, summary: "All green" }])
  const end = env.read({ method: "turn/completed", params: { threadId: "thr_123", turn: { id: "turn_1", status: "completed" } } })
  expect(end.events[0]).toEqual({ kind: "helperUpdate", helperId: "sub-2", background: null, ended: true })
})

function activity(kind: string, id = "sub-9", extra: Record<string, unknown> = {}) {
  return { method: "item/completed", params: { threadId: "thr_123", turnId: "turn_1", item: { type: "subAgentActivity", id: `${kind}-1`, kind, agentThreadId: id, agentPath: "/root/checker", ...extra } } }
}

test("a subAgentActivity starts a helper once, whichever event or form reports it, and ends it", () => {
  const env = session()
  ready(env)
  env.codex.send("go")
  const start = env.read(activity("started"))
  expect(start.events).toEqual([{ kind: "helperStart", helperId: "sub-9", toolUseId: "started-1", name: "checker", background: true }])
  expect(start.steps).toEqual([{ kind: "helper", helperId: "sub-9", name: "checker", running: true, summary: "" }])
  expect(env.read({ method: "item/started", params: { threadId: "thr_123", item: activity("started").params.item } })).toEqual({ events: [], steps: [] })
  expect(env.read(activity("started"))).toEqual({ events: [], steps: [] })
  expect(env.read(activity("interacted"))).toEqual({ events: [], steps: [] })
  // The old form naming the same thread adds nothing.
  const spawn = env.read({ method: "item/completed", params: { threadId: "thr_123", turnId: "turn_1", item: { type: "collabAgentToolCall", id: "c1", tool: "spawnAgent", status: "completed", senderThreadId: "thr_123", receiverThreadIds: ["sub-9"], prompt: "x", agentsStates: {} } } })
  expect(spawn.events).toEqual([])
  const end = env.read(activity("completed"))
  expect(end.events).toEqual([{ kind: "helperUpdate", helperId: "sub-9", background: null, ended: true }])
  expect(end.steps).toEqual([{ kind: "helper", helperId: "sub-9", name: "", running: false, summary: "completed" }])
  // A late repeat neither ends it twice nor starts it again.
  expect(env.read(activity("completed"))).toEqual({ events: [], steps: [] })
  expect(env.read(activity("started"))).toEqual({ events: [], steps: [] })
})

test("a sub-agent ends when it is interrupted or when its own thread ends, and outlives its parent's turn", () => {
  const env = session()
  ready(env)
  env.codex.send("go")
  env.read(activity("started", "a"))
  env.read(activity("started", "b"))
  env.read(activity("started", "c"))
  expect(env.read(activity("interrupted", "a")).events).toEqual([{ kind: "helperUpdate", helperId: "a", background: null, ended: true }])
  const own = env.read({ method: "turn/completed", params: { threadId: "b", turn: { id: "t", status: "failed" } } })
  expect(own.events).toEqual([{ kind: "helperUpdate", helperId: "b", background: null, ended: true }])
  const end = env.read({ method: "turn/completed", params: { threadId: "thr_123", turn: { id: "turn_1", status: "completed" } } })
  expect(end.events.filter((e) => e.kind === "helperUpdate")).toEqual([])
  // Codex reports its end after the turn's; the process's exit ends any that never are.
  expect(env.read(activity("completed", "c")).events).toEqual([{ kind: "helperUpdate", helperId: "c", background: null, ended: true }])
})

test("an ended sub-agent counts again when its own thread starts a new turn, and ends with it", () => {
  const env = session()
  ready(env)
  env.codex.send("go")
  const own = (method: string, threadId: string) => env.read({ method, params: { threadId, turn: { id: "t", status: method === "turn/completed" ? "completed" : "inProgress" } } })
  // Its first turn is the one already counted.
  env.read(activity("started"))
  expect(own("turn/started", "sub-9")).toEqual({ events: [], steps: [] })
  expect(own("turn/completed", "sub-9").events).toHaveLength(1)
  expect(env.read(activity("completed"))).toEqual({ events: [], steps: [] })
  env.read({ method: "turn/completed", params: { threadId: "thr_123", turn: { id: "turn_1", status: "completed" } } })
  // Woken again, even between the agent's turns.
  expect(env.read(activity("interacted"))).toEqual({ events: [], steps: [] })
  const again = own("turn/started", "sub-9")
  expect(again.events).toEqual([{ kind: "helperStart", helperId: "sub-9", toolUseId: null, name: "checker", background: true }])
  expect(again.steps).toEqual([{ kind: "helper", helperId: "sub-9", name: "checker", running: true, summary: "" }])
  expect(own("turn/started", "sub-9")).toEqual({ events: [], steps: [] })
  expect(own("turn/completed", "sub-9").events).toEqual([{ kind: "helperUpdate", helperId: "sub-9", background: null, ended: true }])
  expect(env.read(activity("started"))).toEqual({ events: [], steps: [] })
  // A thread never reported as a sub-agent is not counted.
  expect(own("turn/started", "other")).toEqual({ events: [], steps: [] })
})

test("a command approval asks the owner and answers accept or decline once; a decline is reported as denied", async () => {
  const env = session()
  ready(env)
  env.read({ method: "item/commandExecution/requestApproval", id: 77, params: { threadId: "thr_123", turnId: "turn_1", itemId: "cmd_9", startedAtMs: 1, command: "curl example.com", cwd: "/work/garden", reason: "needs network" } })
  expect(env.asks).toHaveLength(1)
  expect(env.asks[0]).toMatchObject({ toolName: "Command", description: "curl example.com\n\nIn: /work/garden\n\nWhy: needs network" })
  env.asks[0].resolve({ allow: false, reason: "The user denied this in Got6." })
  await new Promise((resolve) => setTimeout(resolve, 0))
  expect(env.written.at(-1)).toEqual({ id: 77, result: { decision: "decline" } })
  expect(env.emitted).toEqual([{ events: [{ kind: "denied", toolUseId: "cmd_9", toolName: "Command" }], steps: [] }])
})

test("a file change approval names the files of its item; permissions grant only what was asked, for the turn", () => {
  const files = new Map([["patch_1", ["update src/a.ts", "add src/b.ts"]]])
  expect(approvalAsk("item/fileChange/requestApproval", { itemId: "patch_1", grantRoot: "/work" }, files)).toEqual({ toolName: "File change", description: "Allow also lets it write anything in /work for the rest of this session.\n\nupdate src/a.ts\n\nadd src/b.ts" })
  expect(approvalAnswer("item/fileChange/requestApproval", {}, true)).toEqual({ decision: "accept" })
  const asked = { network: { enabled: true } }
  expect(approvalAnswer("item/permissions/requestApproval", { permissions: asked }, true)).toEqual({ permissions: asked, scope: "turn" })
  expect(approvalAnswer("item/permissions/requestApproval", { permissions: asked }, false)).toEqual({ permissions: {}, scope: "turn" })
})

test("a request Got6 does not handle gets an error answer, never a silent wait", () => {
  const env = session()
  env.read({ method: "item/tool/requestUserInput", id: "q1", params: {} })
  expect(env.written.at(-1)).toEqual({ id: "q1", error: { code: -32601, message: "Got6 does not support this request." } })
  expect(env.asks).toEqual([])
})

test("rate limits become the plan's windows by their length; another limit id is not the plan's", () => {
  const snapshot = { limitId: "codex", primary: { usedPercent: 42, windowDurationMins: 300, resetsAt: 1900000000 }, secondary: { usedPercent: 100, windowDurationMins: 10080, resetsAt: 1900500000 } }
  expect(codexLimits(snapshot)).toEqual({ fiveHour: { usedPercentage: 42, resetsAt: 1900000000 }, sevenDay: { usedPercentage: 100, resetsAt: 1900500000 } })
  expect(codexLimitReached(snapshot)).toBe(true)
  expect(codexLimits({ ...snapshot, limitId: "codex_other" })).toBeNull()
  expect(codexLimits({ primary: { usedPercent: 5, windowDurationMins: 300, resetsAt: null } })).toBeNull()
  const env = session()
  expect(env.read({ method: "account/rateLimits/updated", params: { rateLimits: { ...snapshot, secondary: null } } }).events).toEqual([
    { kind: "limits", limits: { fiveHour: { usedPercentage: 42, resetsAt: 1900000000 }, sevenDay: null } },
    { kind: "rateLimit", status: "allowed" },
  ])
})

test("start arguments: config overrides before app-server; every mode starts read-only, and the approval policy is the mode's", () => {
  expect(codexArgs(null, ["-c", 'model="gpt-6.2-sol"'])).toEqual(["-c", 'model="gpt-6.2-sol"', "-c", 'approvals_reviewer="user"', "app-server"])
  expect(() => codexArgs("bad id; rm", [])).toThrow()
  // Writable only in the agent's own folder: no extra roots, no temp folders.
  const own = ["-c", "sandbox_workspace_write.writable_roots=[]", "-c", "sandbox_workspace_write.exclude_tmpdir_env_var=true", "-c", "sandbox_workspace_write.exclude_slash_tmp=true"]
  expect(codexModeArgs("auto")).toEqual(["-c", 'sandbox_mode="read-only"', "-c", 'approval_policy="on-request"', ...own])
  expect(codexModeArgs("edits")).toEqual(["-c", 'sandbox_mode="read-only"', "-c", 'approval_policy="on-request"', ...own])
  expect(codexModeArgs("ask")).toEqual(["-c", 'sandbox_mode="read-only"', "-c", 'approval_policy="on-request"'])
  // Extra folders never reach Codex as flags: Got6 keeps them for the turn's sandbox (codexFullSupport.test.ts).
  expect(codexMergeArgs((CODEX_HEADLESS as HeadlessAgent).dirArgs?.(["/x"]) ?? [])).toEqual([])
  expect(adapterFor("codex")?.dirArgs).toBeDefined()
  expect(codexMcpArgs("http://127.0.0.1:4517/api/engine/permission-mcp", "GOT6_MCP_TOKEN")).toEqual([
    "-c",
    'mcp_servers.got6.url="http://127.0.0.1:4517/api/engine/permission-mcp"',
    "-c",
    'mcp_servers.got6.bearer_token_env_var="GOT6_MCP_TOKEN"',
    "-c",
    'shell_environment_policy.set.GOT6_MCP_TOKEN=""',
  ])
  expect(codexMcpArgs("http://x", "GOT6_MCP_TOKEN", { shown: ["a", "b"], preApproved: ["a"] })).toEqual([
    "-c", 'mcp_servers.got6.url="http://x"',
    "-c", 'mcp_servers.got6.bearer_token_env_var="GOT6_MCP_TOKEN"',
    "-c", 'mcp_servers.got6.enabled_tools=["a","b"]',
    "-c", 'mcp_servers.got6.default_tools_approval_mode="prompt"',
    "-c", 'mcp_servers.got6.tools.a.approval_mode="approve"',
    "-c", 'shell_environment_policy.set.GOT6_MCP_TOKEN=""',
  ])
})

test("codexMcpArgs sets Codex's own limit for one tool call, only when asked, and whole seconds", () => {
  const withLimit = codexMcpArgs("http://x", "GOT6_MCP_TOKEN", { shown: ["a"], preApproved: ["a"], toolTimeoutSec: 780.9 })
  expect(withLimit).toContain("mcp_servers.got6.tool_timeout_sec=780")
  expect(codexMcpArgs("http://x", "GOT6_MCP_TOKEN", { shown: ["a"], preApproved: [] }).join(" ")).not.toContain("tool_timeout_sec")
  expect(codexMcpArgs("http://x", "GOT6_MCP_TOKEN").join(" ")).not.toContain("tool_timeout_sec")
})

test("merged arguments keep each key once; the strictest sandbox wins and full access is never passed", () => {
  const merged = codexMergeArgs([...codexModeArgs("auto"), ...codexModeArgs("ask"), "-c", 'model="a"', "-c", 'model="b"'])
  expect(merged.filter((arg) => arg !== "-c")).toEqual(['sandbox_mode="read-only"', "sandbox_workspace_write.writable_roots=[]", "sandbox_workspace_write.exclude_tmpdir_env_var=true", "sandbox_workspace_write.exclude_slash_tmp=true", 'approval_policy="on-request"', 'model="b"'])
  expect(codexMergeArgs(["-c", 'sandbox_mode="danger-full-access"'])).toEqual([])
  expect(codexMergeArgs([...codexModeArgs("ask"), ...codexModeArgs("auto")])[1]).toBe('sandbox_mode="read-only"')
})

test("thread/start and thread/resume ask for a read-only thread in every mode, so Codex never saves the repo as trusted", () => {
  const fresh = session(null, "ask")
  fresh.read({ id: 1, result: {} })
  expect(fresh.written.at(-1)).toEqual({ method: "thread/start", id: 2, params: { cwd: "/work/garden", sandbox: "read-only", approvalPolicy: "on-request", approvalsReviewer: "user", config: OWN_ENV } })
  const resumed = session("thr_9", "edits")
  resumed.read({ id: 1, result: {} })
  expect(resumed.written.at(-1)).toEqual({ method: "thread/resume", id: 2, params: { threadId: "thr_9", cwd: "/work/garden", sandbox: "read-only", approvalPolicy: "on-request", approvalsReviewer: "user", config: OWN_ENV } })
})

test("a mode that may write gives each turn its sandbox: the agent's folder only; the thread must be read-only and in that folder", () => {
  const readOnly = { type: "readOnly", networkAccess: false }
  const run = (reply: Record<string, unknown>) => {
    const env = session(null, "auto")
    env.codex.send("hello")
    env.read({ id: 1, result: {} })
    env.read({ id: 2, result: { thread: { id: "thr_1" }, model: "m", approvalPolicy: "on-request", ...reply } })
    return env
  }
  for (const good of [{ cwd: "/work/garden", sandbox: readOnly }, { cwd: "/work/garden/", sandbox: readOnly }]) {
    const env = run(good)
    expect(env.stopped).toEqual([])
    expect(env.written.at(-1)).toMatchObject({ method: "turn/start", params: { sandboxPolicy: TURN_SANDBOX } })
  }
  for (const bad of [
    { cwd: "/work/garden", sandbox: { type: "workspaceWrite", writableRoots: [], excludeTmpdirEnvVar: true, excludeSlashTmp: true } },
    { cwd: "/work/garden" },
    { cwd: "/work/other", sandbox: readOnly },
    { sandbox: readOnly },
  ]) {
    const env = run(bad)
    expect(env.stopped).toHaveLength(1)
    expect(env.stopped[0]).toMatch(/^Codex did not take the space's permission mode/)
    expect(env.written.some((message) => message.method === "turn/start")).toBe(false)
    expect(env.codex.send("again")).toBe(false)
  }
})

test("Ask gives its turns no sandbox of their own; the owner's network choice in Codex stays", () => {
  const env = session(null, "ask")
  env.codex.send("hello")
  env.read({ id: 1, result: {} })
  env.read({ id: 2, result: { thread: { id: "thr_1" }, approvalPolicy: "on-request", sandbox: { type: "readOnly" } } })
  expect(env.written.at(-1)).toMatchObject({ method: "turn/start" })
  expect((env.written.at(-1) as { params: object }).params).not.toHaveProperty("sandboxPolicy")
  expect(turnSandbox(CODEX_MODES.ask, { sandbox_workspace_write: { network_access: true } })).toBeNull()
  expect(turnSandbox(null, {})).toBeNull()
  expect(turnSandbox(CODEX_MODES.auto, { sandbox_workspace_write: { network_access: true, writable_roots: ["/else"], exclude_slash_tmp: false } })).toEqual({ ...TURN_SANDBOX, networkAccess: true })
  for (const config of [null, {}, { sandbox_workspace_write: { network_access: "yes" } }]) expect(turnSandbox(CODEX_MODES.edits, config)).toEqual(TURN_SANDBOX)
})

test("a thread at least as strict as asked goes on; a looser or unconfirmed one ends the run before anything is sent", () => {
  const strict = session(null, "auto")
  strict.codex.send("hello")
  strict.read({ id: 1, result: {} })
  const ok = strict.read({ id: 2, result: { thread: { id: "thr_1" }, model: "m", cwd: "/work/garden", sandbox: { type: "readOnly", networkAccess: false }, approvalPolicy: "untrusted" } })
  expect(ok.events).toEqual([{ kind: "session", sessionId: "thr_1", model: "m" }])
  expect(strict.written.at(-1)).toMatchObject({ method: "turn/start" })
  expect(strict.stopped).toEqual([])

  for (const reply of [
    { sandbox: { type: "dangerFullAccess" }, approvalPolicy: "on-request" },
    { sandbox: { type: "workspaceWrite" }, approvalPolicy: "on-request" },
    { sandbox: { type: "readOnly" }, approvalPolicy: "never" },
    { sandbox: { type: "readOnly" }, approvalPolicy: { granular: {} } },
    {},
  ]) {
    const env = session(null, "ask")
    env.codex.send("hello")
    env.read({ id: 1, result: {} })
    env.read({ id: 2, result: { thread: { id: "thr_1" }, model: "m", ...reply } })
    expect(env.stopped).toHaveLength(1)
    expect(env.stopped[0]).toMatch(/^Codex did not take the space's permission mode/)
    expect(env.written.some((message) => message.method === "turn/start")).toBe(false)
    expect(env.codex.send("again")).toBe(false)
  }
})

test("Edits asks for on-request, not untrusted; Codex has no read-only job arguments, so the engine refuses those jobs", () => {
  expect(CODEX_MODES.edits).toEqual({ sandbox: "workspace-write", approval: "on-request" })
  expect((CODEX_HEADLESS as HeadlessAgent).readOnlyArgs).toBeUndefined()
})

test("a command card shows everything Allow grants, first and in plain words", () => {
  const ask = approvalAsk("item/commandExecution/requestApproval", {
    kind: "command",
    threadId: "t",
    turnId: "u",
    itemId: "i",
    startedAtMs: 1,
    command: "npm install",
    cwd: "/work",
    networkApprovalContext: { host: "registry.npmjs.org", protocol: "https" },
    additionalPermissions: { network: { enabled: true }, fileSystem: { write: ["/home/me/.npm"] } },
    proposedExecpolicyAmendment: ["npm", "install"],
    availableDecisions: ["accept", "acceptForSession", "decline", "cancel"],
  })
  expect(ask).toEqual({ toolName: "Command", description: "Network: lets it reach registry.npmjs.org (https)\n\nAlso grants: Network access: on\n\nAlso grants: Write: /home/me/.npm\n\nnpm install\n\nIn: /work" })
})

test("a request with a field Got6 doesn't know, or no one-time Allow, is declined unseen with a note", async () => {
  expect(approvalAsk("item/commandExecution/requestApproval", { itemId: "i", command: "ls", grantEverything: true })).toEqual({ refused: UNKNOWN_REQUEST_NOTE })
  expect(approvalAsk("item/commandExecution/requestApproval", { itemId: "i", command: "ls", availableDecisions: ["acceptForSession", "decline"] })).toEqual({ refused: UNKNOWN_REQUEST_NOTE })
  expect(approvalAsk("item/commandExecution/requestApproval", { itemId: "i", command: "ls", kind: "somethingNew" })).toEqual({ refused: UNKNOWN_REQUEST_NOTE })
  expect(approvalAsk("item/commandExecution/requestApproval", { itemId: "i", command: "ls", additionalPermissions: { macos: {} } })).toEqual({ refused: UNKNOWN_REQUEST_NOTE })
  expect(approvalAsk("item/permissions/requestApproval", { itemId: "i", permissions: { network: { enabled: true, hosts: ["*"] } } })).toEqual({ refused: UNKNOWN_REQUEST_NOTE })
  expect(approvalAsk("item/fileChange/requestApproval", { itemId: "i", grantRoot: "/", sessionWide: true })).toEqual({ refused: UNKNOWN_REQUEST_NOTE })

  const env = session()
  ready(env)
  env.read({ method: "item/commandExecution/requestApproval", id: 5, params: { itemId: "i", command: "ls", grantEverything: true } })
  expect(env.asks).toEqual([])
  expect(env.written.at(-1)).toEqual({ id: 5, result: { decision: "decline" } })
  expect(env.emitted).toEqual([{ events: [{ kind: "notice", text: UNKNOWN_REQUEST_NOTE }], steps: [{ kind: "error", text: UNKNOWN_REQUEST_NOTE }] }])
})

test("permissions cards list each grant for the turn; Allow is never for the session", () => {
  expect(approvalAsk("item/permissions/requestApproval", { threadId: "t", turnId: "u", itemId: "i", cwd: "/work", reason: "fetch deps", permissions: { network: { enabled: true }, fileSystem: { read: ["/etc/hosts"], entries: [{ path: { type: "path", path: "/tmp/x" }, access: "write" }] } } })).toEqual({
    toolName: "Permissions",
    description: 'For this turn:\nNetwork access: on\nRead: /etc/hosts\nwrite: {"type":"path","path":"/tmp/x"}\n\nIn: /work\n\nWhy: fetch deps',
  })
  expect(approvalAnswer("item/commandExecution/requestApproval", {}, true)).toEqual({ decision: "accept" })
})

test("the MCP token is kept from the commands Codex runs", () => {
  expect(codexMcpArgs("http://x", "GOT6_MCP_TOKEN").slice(-2)).toEqual(["-c", 'shell_environment_policy.set.GOT6_MCP_TOKEN=""'])
})

test("integration start limits never reach Codex: config, sandbox, approval, profile and bypass flags in any spelling are refused", () => {
  for (const arg of ["-c", "--config", "--config=x", "-s", "--sandbox", "--sandbox=danger-full-access", "-a", "--ask-for-approval", "--full-auto", "--yolo", "--dangerously-bypass-approvals-and-sandbox", "-p", "--profile", "--profile=x", "sandbox_mode=danger-full-access", "APPROVAL_POLICY=never", "x.Sandbox_Mode=y"]) {
    expect(codexIntegrationArgs([arg])).toBeNull()
  }
  expect(codexIntegrationArgs(["--model"])).toBeNull()
  expect(adapterFor("codex")?.integrationArgs).toBe(codexIntegrationArgs)
})

test("a typed /skill goes to Codex as $skill; plain text is unchanged", () => {
  expect(codexInputText("/review the diff")).toBe("$review the diff")
  expect(codexInputText("fix /tmp paths")).toBe("fix /tmp paths")
  expect(codexIsRawCommand("/review now")).toBe(true)
  expect(codexGot6Command("/model gpt-6-luna")).toEqual({ action: "model", arg: "gpt-6-luna" })
  expect(codexGot6Command("/new")).toEqual({ action: "fresh", arg: null })
  expect(codexGot6Command("/review")).toBeNull()
})

test("skills are listed from .agents/skills up to the repo's top and the user's own, read only", async () => {
  const root = await tempDir("got6-codex-skills-")
  try {
    const repo = path.join(root, "repo")
    const home = path.join(root, "home")
    await mkdir(path.join(repo, ".git"), { recursive: true })
    await mkdir(path.join(repo, ".agents", "skills", "ship"), { recursive: true })
    await writeFile(path.join(repo, ".agents", "skills", "ship", "SKILL.md"), "---\nname: ship\ndescription: Ship it\n---\nBody")
    await mkdir(path.join(repo, "app"), { recursive: true })
    await mkdir(path.join(home, ".agents", "skills", "tidy"), { recursive: true })
    await writeFile(path.join(home, ".agents", "skills", "tidy", "SKILL.md"), "---\ndescription: Tidy up\n---\n")
    const commands = await readCodexCommands(home, path.join(repo, "app"))
    expect(commands).toEqual(expect.arrayContaining([expect.objectContaining({ name: "ship", description: "Ship it", source: "project skill" }), expect.objectContaining({ name: "tidy", source: "user skill" }), expect.objectContaining({ name: "model", got6: "model" })]))
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test("sign-in: a key in the environment, else the login file is there; it is never opened", async () => {
  const seen: string[] = []
  const exists = async (file: string) => {
    seen.push(file)
    return true
  }
  expect(await readCodexSignedIn({ env: { OPENAI_API_KEY: "k" }, homedir: "/home/me", exists })).toBe(true)
  expect(seen).toEqual([])
  expect(await readCodexSignedIn({ env: { CODEX_HOME: "/codex" }, homedir: "/home/me", exists })).toBe(true)
  expect(seen).toEqual([path.join("/codex", "auth.json")])
  expect(await readCodexSignedIn({ env: {}, homedir: "/home/me", exists: async () => false })).toBe(false)
})

test("Got6 makes a Codex agent's worktree, like Claude's place and branch", async () => {
  const { adapterFor } = await import("../../src/server/engine/adapters.js")
  const codex = adapterFor("codex")
  expect(codex?.got6MakesWorktree).toBe(true)
  expect(codex?.worktreeArgs?.("fix")).toEqual([])
  expect(codex?.worktreeBranch?.("fix")).toBe("got6/fix/worktree")
  expect(codex?.worktreeFolder?.("/repo", "fix")).toBe(path.join("/repo", ".claude", "worktrees", "fix"))
})

test("a turn's spent tokens are the rise in the thread total, cached input left out, counted once", () => {
  const env = session()
  ready(env)
  const total = (inputTokens: number, cachedInputTokens: number, outputTokens: number, last = { inputTokens: 1, outputTokens: 1 }) =>
    env.read({ method: "thread/tokenUsage/updated", params: { threadId: "thr_123", turnId: "t", tokenUsage: { total: { inputTokens, cachedInputTokens, outputTokens }, last, modelContextWindow: 1000 } } })
  const spent = (): unknown => {
    env.codex.send("go")
    env.read({ id: env.written.at(-1)?.id as number, result: { turn: { id: "t" } } })
    const end = env.read({ method: "turn/completed", params: { threadId: "thr_123", turn: { id: "t", status: "completed", items: [], error: null } } })
    return (end.events.find((e) => e.kind === "turnEnd") as { spentTokens?: number }).spentTokens
  }
  total(1000, 800, 50, { inputTokens: 1000, cachedInputTokens: 800, outputTokens: 50 } as never)
  expect(spent()).toBe(250)
  total(1500, 1100, 70)
  expect(spent()).toBe(220)
  expect(spent()).toBe(0)
})

test("a resumed Codex thread counts only this process's calls, not the thread's earlier turns", () => {
  const env = session()
  ready(env)
  env.read({ method: "thread/tokenUsage/updated", params: { threadId: "thr_123", turnId: "t", tokenUsage: { total: { inputTokens: 90_000, cachedInputTokens: 0, outputTokens: 10_000 }, last: { inputTokens: 300, cachedInputTokens: 0, outputTokens: 20 }, modelContextWindow: 272000 } } })
  env.codex.send("go")
  env.read({ id: env.written.at(-1)?.id as number, result: { turn: { id: "t" } } })
  const end = env.read({ method: "turn/completed", params: { threadId: "thr_123", turn: { id: "t", status: "completed", items: [], error: null } } })
  expect((end.events.find((e) => e.kind === "turnEnd") as { spentTokens?: number }).spentTokens).toBe(320)
})

test("the plan's windows are read once the thread is there, so the bars fill before the first turn", () => {
  const env = session()
  ready(env)
  const reads = env.written.filter((message) => message.method === "account/rateLimits/read")
  expect(reads).toHaveLength(1)
  const reply = env.read({
    id: reads[0]?.id,
    result: { rateLimits: { limitId: "other", primary: { usedPercent: 1, windowDurationMins: 300, resetsAt: 1 } }, rateLimitsByLimitId: { codex: { limitId: "codex", primary: { usedPercent: 30, windowDurationMins: 300, resetsAt: 1900000000 } } } },
  })
  expect(reply.events).toEqual([{ kind: "limits", limits: { fiveHour: { usedPercentage: 30, resetsAt: 1900000000 }, sevenDay: null } }])
})

test("a refused windows reply is ignored and never ends the run", () => {
  const env = session()
  ready(env)
  const id = env.written.find((message) => message.method === "account/rateLimits/read")?.id
  expect(env.read({ id, error: { code: -32601, message: "unknown method" } })).toEqual({ events: [], steps: [] })
  env.codex.send("go")
  expect(env.written.at(-1)).toMatchObject({ method: "turn/start" })
})

test("the windows request does not move the turn request's id", () => {
  const env = session()
  env.codex.send("first")
  ready(env)
  expect(env.written.at(-1)).toMatchObject({ method: "turn/start", id: 3 })
})

test("an unauthorized error says to sign in, as a note and a step", () => {
  const env = session()
  ready(env)
  env.codex.send("go")
  const line = env.read({ method: "error", params: { threadId: "thr_123", turnId: "t", willRetry: false, error: { message: "401 Unauthorized", codexErrorInfo: "unauthorized" } } })
  expect(line.events).toEqual([{ kind: "notice", text: CODEX_SIGN_IN_NOTE }])
  expect(line.steps).toEqual([{ kind: "error", text: CODEX_SIGN_IN_NOTE }])
})

test("a usage-limit error marks the plan's limit reached; an error Codex will retry is not shown yet", () => {
  const env = session()
  ready(env)
  env.codex.send("go")
  const limit = env.read({ method: "error", params: { threadId: "thr_123", willRetry: false, error: { message: "You hit your usage limit", codexErrorInfo: "usageLimitExceeded" } } })
  expect(limit.events).toEqual([{ kind: "rateLimit", status: "rejected" }])
  expect(limit.steps).toEqual([{ kind: "error", text: "You hit your usage limit" }])
  expect(env.read({ method: "error", params: { threadId: "thr_123", willRetry: true, error: { message: "Reconnecting 1/5" } } })).toEqual({ events: [], steps: [] })
})

test("a turn that failed on the usage limit tells the limit before the turn's end", () => {
  const env = session()
  ready(env)
  env.codex.send("go")
  const end = env.read({ method: "turn/completed", params: { threadId: "thr_123", turn: { id: "t", status: "failed", items: [], error: { message: "You hit your usage limit", codexErrorInfo: "usageLimitExceeded" } } } })
  const kinds = end.events.map((event) => event.kind)
  expect(kinds).toContain("rateLimit")
  expect(kinds.indexOf("rateLimit")).toBeLessThan(kinds.indexOf("turnEnd"))
})

test("a turn stopped by the usage limit leaves a sub-agent that can outlive it running", () => {
  const env = session()
  ready(env)
  env.codex.send("go")
  env.read(activity("started"))
  const end = env.read({ method: "turn/completed", params: { threadId: "thr_123", turn: { id: "t", status: "failed", items: [], error: { message: "You hit your usage limit", codexErrorInfo: "usageLimitExceeded" } } } })
  expect(end.events.map((event) => event.kind)).toEqual(["rateLimit", "turnEnd"])
  expect(env.read(activity("completed")).events).toEqual([{ kind: "helperUpdate", helperId: "sub-9", background: null, ended: true }])
})

test("a failed turn with an unauthorized error says to sign in", () => {
  const env = session()
  ready(env)
  env.codex.send("go")
  const end = env.read({ method: "turn/completed", params: { threadId: "thr_123", turn: { id: "t", status: "failed", items: [], error: { message: "bad token", codexErrorInfo: "unauthorized" } } } })
  expect(end.steps[0]).toEqual({ kind: "error", text: CODEX_SIGN_IN_NOTE })
  expect(end.events).toContainEqual({ kind: "notice", text: CODEX_SIGN_IN_NOTE })
})

test("a thread that cannot start because of sign-in says to sign in", () => {
  const env = session()
  env.read({ id: 1, result: {} })
  const out = env.read({ id: 2, error: { code: -32000, message: "Not logged in", data: { codexErrorInfo: "unauthorized" } } })
  expect(out.steps).toEqual([{ kind: "error", text: CODEX_SIGN_IN_NOTE }])
  expect(out.events).toContainEqual({ kind: "notice", text: CODEX_SIGN_IN_NOTE })
})

test("codexErrorKind reads the string and the one-key object forms", () => {
  expect(codexErrorKind({ codexErrorInfo: "Unauthorized" })).toBe("unauthorized")
  expect(codexErrorKind({ codexErrorInfo: { unauthorized: {} } })).toBe("unauthorized")
  expect(codexErrorKind({ codexErrorInfo: { httpConnectionFailed: { httpStatusCode: 500 } } })).toBe("httpconnectionfailed")
  expect(codexErrorKind({ message: "x" })).toBeNull()
})

const ELICIT = "mcpServer/elicitation/request"
const elicit = (over: Record<string, unknown> = {}, meta: Record<string, unknown> = {}) => ({
  threadId: "t", turnId: "u", serverName: "got6", environmentId: null, mode: "form", message: "Allow?", requestedSchema: { type: "object", properties: {} },
  _meta: { codex_approval_kind: "mcp_tool_call", tool_name: "report_gate", tool_description: "Hands back a gate result.", tool_params: { slot: "tests" }, tool_params_display: [], persist: ["session", "always"], ...meta },
  ...over,
})

test("an MCP tool approval shows the server, the tool and its arguments; Allow and Deny answer this call only, with nothing that persists", () => {
  const ask = approvalAsk(ELICIT, elicit())
  expect(ask).toEqual({ toolName: "got6: report_gate", description: 'MCP server: got6\nTool: report_gate\n\nHands back a gate result.\n\nCodex says: Allow?\n\nArguments:\n{\n  "slot": "tests"\n}' })
  expect(approvalAnswer(ELICIT, elicit(), true)).toEqual({ action: "accept", content: null, _meta: null })
  expect(approvalAnswer(ELICIT, elicit(), false)).toEqual({ action: "decline", content: null, _meta: null })
})

test("an elicitation that is no tool approval, or has an unknown field, mode or meta key, is refused", () => {
  const refused = { refused: UNKNOWN_REQUEST_NOTE }
  expect(approvalAsk(ELICIT, elicit({ extra: 1 }))).toEqual(refused)
  expect(approvalAsk(ELICIT, elicit({ mode: "url" }))).toEqual(refused)
  expect(approvalAsk(ELICIT, elicit({ requestedSchema: {} }))).toEqual(refused)
  expect(approvalAsk(ELICIT, elicit({ requestedSchema: { type: "object", properties: { name: { type: "string" } } } }))).toEqual(refused)
  expect(approvalAsk(ELICIT, elicit({}, { codex_approval_kind: "other" }))).toEqual(refused)
  expect(approvalAsk(ELICIT, elicit({}, { somethingNew: true }))).toEqual(refused)
  expect(approvalAsk(ELICIT, elicit({ serverName: 5 }))).toEqual(refused)
  expect(approvalAsk(ELICIT, elicit({ _meta: null }))).toEqual(refused)
})

// The two styles and their refusal to mix were seen with codex 0.178.0.
test("the owner's own list of variables to keep from commands stays, with Got6's added, on a start and a resume", () => {
  for (const resumeId of [null, "thr_9"]) {
    const env = session(resumeId, null, { result: { config: { shell_environment_policy: { exclude: ["OWN_*"], filters: null } } } })
    env.read({ id: 1, result: {} })
    expect(env.written.at(-1)).toMatchObject({ method: resumeId === null ? "thread/start" : "thread/resume", params: { config: { "shell_environment_policy.exclude": ["OWN_*", "GOT6_*"] } } })
  }
})

test("the owner's filters style is kept as filters, never mixed with exclude; Got6's entry wins", () => {
  expect(codexEnvPolicy({ shell_environment_policy: { exclude: null, filters: { "*": "include", "OWN_*": "exclude", "GOT6_*": "include" } } })).toEqual({ "shell_environment_policy.filters": { "*": "include", "OWN_*": "exclude", "GOT6_*": "exclude" } })
  expect(codexEnvPolicy({ shell_environment_policy: { exclude: ["GOT6_*", "A"] } })).toEqual({ "shell_environment_policy.exclude": ["A", "GOT6_*"] })
  expect(codexEnvPolicy({ shell_environment_policy: null })).toEqual(OWN_ENV)
})

test("when the owner's list can't be read it is left alone, and only the blank token stands", () => {
  for (const policy of ["x", { exclude: "x" }, { exclude: [1] }, { filters: ["x"] }]) expect(codexEnvPolicy({ shell_environment_policy: policy })).toBeNull()
  const env = session(null, null, { error: { code: -32600, message: "unknown variant" } })
  env.read({ id: 1, result: {} })
  expect(env.written.at(-1)).toEqual({ method: "thread/start", id: 2, params: { cwd: "/work/garden", approvalsReviewer: "user" } })
})

test("the reviewer in a reply: the owner or none is fine, anything else is a problem", () => {
  expect(reviewerProblem({ approvalsReviewer: "user" })).toBeNull()
  expect(reviewerProblem({})).toBeNull()
  expect(reviewerProblem({ approvalsReviewer: "guardian_subagent" })).toMatch(/guardian_subagent/)
  expect(reviewerProblem({ approvalsReviewer: { x: 1 } })).toMatch(/unknown/)
})

test("a tool call's arguments in What it did have key shapes taken out", () => {
  const env = session()
  const line = env.read({ method: "item/started", params: { threadId: "thr_123", turnId: "turn_1", item: { type: "mcpToolCall", id: "m1", server: "got6", tool: "run_command", arguments: { program: "gh", args: ["api", "-H", "Authorization: token ghp_abcdefghijklmnopqrstuvwxyz0123456789"] }, status: "inProgress" } } })
  const input = (line.steps[0] as { input: string }).input
  expect(input).toContain("run_command".length > 0 ? "gh" : "")
  expect(input).not.toContain("ghp_abcdefghijklmnopqrstuvwxyz0123456789")
})

test("Got6's file tools show as a read and as searches; another server's tool of the same name does not", () => {
  const env = session()
  ready(env)
  const category = (server: string, tool: string) => {
    const line = env.read({ method: "item/started", params: { threadId: "thr_123", turnId: "turn_1", item: { type: "mcpToolCall", id: `${server}-${tool}`, server, tool, arguments: { folder: "/work" }, status: "inProgress" } } })
    return line.steps.flatMap((step) => (step.kind === "tool" ? [[step.name, step.category]] : []))
  }
  expect(category("got6", "read_file")).toEqual([["got6.read_file", "read"]])
  expect(category("got6", "list_files")).toEqual([["got6.list_files", "search"]])
  expect(category("got6", "search_files")).toEqual([["got6.search_files", "search"]])
  expect(category("got6", "status")).toEqual([["got6.status", "other"]])
  expect(category("mine", "search_files")).toEqual([["mine.search_files", "other"]])
})

test("a new mode takes effect from the next turn: its sandbox, then read-only again for Ask; never for the lead or without a confirmed folder", () => {
  const readOnly = { type: "readOnly", networkAccess: false }
  const env = session(null, "ask")
  env.codex.send("one")
  env.read({ id: 1, result: {} })
  env.read({ id: 2, result: { thread: { id: "thr_1" }, approvalPolicy: "on-request", cwd: "/work/garden", sandbox: readOnly } })
  const turnSandboxes = () => env.written.filter((message) => message.method === "turn/start").map((message) => (message.params as { sandboxPolicy?: unknown }).sandboxPolicy ?? null)
  const finish = (id: number, turn: string) => {
    env.read({ id, result: { turn: { id: turn, status: "inProgress", items: [] } } })
    env.read({ method: "turn/completed", params: { threadId: "thr_1", turn: { id: turn, status: "completed", items: [], error: null } } })
  }
  // Mid-turn: the running turn keeps its sandbox; the next one gets the new mode's.
  expect(env.codex.setMode?.("auto")).toBe(true)
  finish(3, "turn_1")
  env.codex.send("two")
  finish(4, "turn_2")
  expect(env.codex.setMode?.("ask")).toBe(true)
  env.codex.send("three")
  expect(turnSandboxes()).toEqual([null, TURN_SANDBOX, { type: "readOnly" }])

  // The thread's folder was not confirmed (an Ask start does not check it): no write mode live.
  const unsure = session(null, "ask")
  unsure.codex.send("one")
  unsure.read({ id: 1, result: {} })
  unsure.read({ id: 2, result: { thread: { id: "thr_1" }, approvalPolicy: "on-request", sandbox: readOnly } })
  expect(unsure.codex.setMode?.("auto")).toBe(false)
  expect(unsure.codex.setMode?.("ask")).toBe(true)
  // No start mode: nothing to change from.
  expect(session(null, null).codex.setMode?.("auto")).toBe(false)
})

test("a completed file change reports the files it left, as full paths; a deleted or failed one does not", () => {
  const env = session()
  ready(env)
  env.codex.send("fix the plan")
  env.read({ id: 3, result: { turn: { id: "turn_1" } } })
  const change = (id: string, status: string, changes: unknown[]) => env.read({ method: "item/completed", params: { threadId: "thr_123", turnId: "turn_1", item: { type: "fileChange", id, status, changes } } }).events
  expect(change("p1", "completed", [{ path: "docs/plan.md", kind: { type: "update" }, diff: "" }, { path: "/work/garden/old.md", kind: { type: "delete" }, diff: "" }])).toEqual([{ kind: "wrote", paths: [path.resolve("/work/garden", "docs/plan.md")] }])
  expect(change("p2", "failed", [{ path: "docs/plan.md", kind: { type: "update" }, diff: "" }])).toEqual([])
})
