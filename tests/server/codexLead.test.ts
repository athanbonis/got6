import { mkdtemp, readFile, rm } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { afterEach, beforeEach, expect, test, vi } from "vitest"
import { CODEX_HEADLESS, CODEX_NO_GUIDANCE_NOTE, CODEX_SIGN_IN_NOTE } from "../../src/server/engine/codex/codexAppServer.js"
import { createMemoryEngineEvents, type EngineEvent } from "../../src/server/engine/engineEvents.js"
import { trackEngineHelpers } from "../../src/server/engine/engineReplies.js"
import { createMemoryEngineSessions, createMemoryEngineSpaces, type EngineSessions } from "../../src/server/engine/engineSessions.js"
import type { HeadlessAgent, HeadlessIo } from "../../src/server/engine/headless.js"
import { spawnOwnedProcess, type OwnedProcess } from "../../src/server/engine/ownedProcess.js"
import { createPermissionHost } from "../../src/server/permissions/permissionHost.js"
import { createPermissionRequests, type PermissionRequests } from "../../src/server/permissions/permissions.js"
import { createProcessEngine, type ProcessEngine } from "../../src/server/engine/processEngine.js"
import { createSubagentTracker } from "../../src/server/engine/subagents.js"
import { HELD_LEAD_TOOL_NAMES, HELD_LEAD_TOOL_TIMEOUT_SEC, LEAD_COMMAND_ASK_MS, LEAD_COMMAND_RUN_MS } from "../../src/server/engine/toolNames.js"
import { CODEX_FEATURE_CHECK_MS, CODEX_LEAD_COMMAND_NOTE, CODEX_LEAD_EDIT_NOTE, CODEX_LEAD_FOREIGN_CALL_NOTE, CODEX_LEAD_GUIDANCE, CODEX_LEAD_OFF_FEATURES, CODEX_LEAD_SEARCH_NOTE, CODEX_LEAD_SERVERS_NOTE, CODEX_LEAD_UNASKED_NOTE, codexHeldLeadArgs, leadItemProblem, leadThreadConfig } from "../../src/server/engine/codex/codexLead.js"
import { CODEX_LEAD_RESUME_NOTE, leadFallbackNote, CODEX_LEAD_REVIEWER_NOTE, CODEX_LEAD_TOOL_NAME_NOTE, callRule, createCallLedger, leadServers } from "../../src/server/engine/codex/codexLeadMcp.js"
import { agentGuidance } from "../../src/shared/agentGuidance.js"
import type { ActivityStep } from "../../src/shared/activity.js"
import { PERMISSION_MODES, type PermissionMode } from "../../src/shared/permissionMode.js"

// The held lead (Codex as Got6's lead) against the fake. The whole process engine against a fake `codex app-server` (a node script, never the real CLI).
const FAKE_CODEX = fileURLToPath(new URL("../fixtures/fake-codex.mjs", import.meta.url))
const FAKE_HEADLESS: HeadlessAgent = { ...CODEX_HEADLESS, launch: () => ({ file: process.execPath, prefix: [FAKE_CODEX] }) }

let dir: string
let engine: ProcessEngine
let sessions: EngineSessions
let requests: PermissionRequests
let host: ReturnType<typeof createPermissionHost>
let pushed: EngineEvent[]
let exits: Promise<void>[]
let subagents: ReturnType<typeof createSubagentTracker>
let mode: PermissionMode
let steps: string[]
let lead: boolean
let jobReadOnly = false
let connectorsOn = true
let leadMode: PermissionMode = "ask"
// Added to each run's environment; a test may set the fake's switches here.
const runEnv: Record<string, string> = {}

beforeEach(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), "got6-fake-codex-"))
  const events = createMemoryEngineEvents()
  pushed = []
  events.subscribe((event) => {
    pushed.push(event)
  })
  subagents = createSubagentTracker()
  trackEngineHelpers(events, subagents)
  requests = createPermissionRequests()
  // Not listening: the host still asks the owner for a protocol agent; it only has no MCP endpoint to give.
  host = createPermissionHost({ requests, dir, url: () => "http://127.0.0.1:9/unused" })
  exits = []
  mode = "auto"
  lead = true
  jobReadOnly = false
  connectorsOn = true
  leadMode = "ask"
  steps = []
  for (const key of Object.keys(runEnv)) delete runEnv[key]
  const spawn = (command: string, args: readonly string[], cwd: string, env?: Readonly<Record<string, string>>): OwnedProcess => {
    const proc = spawnOwnedProcess(command, args, cwd, env)
    exits.push(new Promise((resolve) => proc.onExit(() => resolve())))
    return proc
  }
  sessions = createMemoryEngineSessions()
  const activity = { record: (_pane: string, _cwd: string, step: ActivityStep) => void steps.push("text" in step ? (step.text ?? "") : ""), ended: () => undefined, endTurn: () => "turn" }
  engine = createProcessEngine({ leadOf: () => lead, jobLimitsOf: () => (lead || jobReadOnly ? { mode: lead ? leadMode : "ask", readOnly: true } : null), activity, sessions, spaces: createMemoryEngineSpaces(), events, spawn, headlessFor: (kind) => (kind === "codex" ? FAKE_HEADLESS : null), permissions: host, permissionModeOf: () => mode, tokenSettingsOf: () => ({ subagentModel: "", helperCap: 0, cacheTtl: "", contextTokens: 0, leadConnectors: connectorsOn }), leadModeOf: () => mode, env: runEnv })
})

afterEach(async () => {
  const snapshot = await engine.snapshot()
  for (const space of snapshot?.spaces ?? []) await engine.closeWorkspace(space.id)
  await Promise.all(exits)
  requests.cancelAll()
  await rm(dir, { recursive: true, force: true })
})


async function startAgent(name: string, args: string[] = []): Promise<string> {
  const space = await engine.createWorkspace("Garden", dir)
  if (!space.ok) throw new Error("no space")
  const tab = await engine.createTab(space.workspaceId, dir, name)
  if (!tab.ok) throw new Error("no tab")
  expect(await engine.startAgent(name, "codex", tab.paneId, args)).toEqual({ ok: true })
  return tab.paneId
}

const replies = (paneId: string): string[] => pushed.flatMap((event) => (event.kind === "reply" && event.paneId === paneId ? [event.text] : []))
const notes = (): string[] => pushed.flatMap((event) => (event.kind === "note" ? [event.text] : []))
const logOf = async (): Promise<string[]> => (await readFile(runEnv.FAKE_CODEX_LOG, "utf8").catch(() => "")).split("\n").filter((line) => line !== "")

async function configOf(paneId: string): Promise<string[]> {
  await engine.prompt(paneId, "config")
  await vi.waitFor(() => expect(replies(paneId)).toHaveLength(1), { timeout: 10_000 })
  return (replies(paneId)[0] ?? "").replace(/^config: /, "").split(" | ")
}

beforeEach(() => {
  runEnv.FAKE_CODEX_LOG = path.join(dir, "log.txt")
})

test("a lead starts with the shell and picture tools off, a read-only sandbox, and asks for everything", async () => {
  const paneId = await startAgent("lead")
  const config = await configOf(paneId)
  expect(config).toContain('sandbox_mode="read-only"')
  expect(config).toContain('approval_policy="on-request"')
  // Auto: Codex's own web search, over its index only.
  expect(config).toContain('web_search="indexed"')
  expect(await logOf()).toEqual(expect.arrayContaining(["experimentalFeature/list", "thread/start"]))
  // The check comes before the thread.
  const log = await logOf()
  expect(log.indexOf("experimentalFeature/list")).toBeLessThan(log.indexOf("thread/start"))
  await engine.prompt(paneId, "params")
  await vi.waitFor(() => expect(replies(paneId)).toHaveLength(2), { timeout: 10_000 })
  const params = JSON.parse(replies(paneId)[1].replace(/^params: /, ""))
  expect(params).toMatchObject({ sandbox: "read-only", approvalPolicy: "on-request" })
  for (const tool of ["read_file", "list_files", "search_files"]) expect(params.developerInstructions).toContain(tool)
  expect(params.developerInstructions).toContain("no shell")
}, 30_000)

test("the lead's tools and its file tools are shown and pre-approved to the lead only", async () => {
  const paneId = await startAgent("lead")
  const config = await configOf(paneId)
  expect(config).toContain(`mcp_servers.got6.enabled_tools=${JSON.stringify(HELD_LEAD_TOOL_NAMES)}`)
  const approved = config.filter((entry) => entry.endsWith('.approval_mode="approve"')).map((entry) => entry.replace(/^mcp_servers\.got6\.tools\./, "").replace(/\.approval_mode.*$/, ""))
  expect(approved).toEqual([...HELD_LEAD_TOOL_NAMES])
  expect(approved).toEqual(expect.arrayContaining(["read_file", "list_files", "search_files"]))
  // run_command is pre-approved at Codex's side: Got6's card is the one gate. Codex waits for it longer than the card does.
  expect(approved).toContain("run_command")
  const timeout = Number((config.find((entry) => entry.startsWith("mcp_servers.got6.tool_timeout_sec=")) ?? "").split("=")[1])
  expect(timeout).toBe(HELD_LEAD_TOOL_TIMEOUT_SEC)
  expect(timeout * 1000).toBeGreaterThan(LEAD_COMMAND_ASK_MS + LEAD_COMMAND_RUN_MS)
})

for (const strict of ["ask", "edits"] as const) {
  test(`in ${strict} the lead's own web search is off, in its arguments and its thread, and it gets Got6's web_search instead`, async () => {
    mode = strict
    const paneId = await startAgent("lead")
    const config = await configOf(paneId)
    expect(config).toContain('web_search="disabled"')
    expect(config).toContain('thread web_search="disabled"')
    expect(config.join(" ")).not.toContain("indexed")
    expect(config).toContain(`mcp_servers.got6.enabled_tools=${JSON.stringify([...HELD_LEAD_TOOL_NAMES, "web_search"])}`)
    // Got6's card is the one gate, as for run_command.
    expect(config).toContain('mcp_servers.got6.tools.web_search.approval_mode="approve"')
  }, 30_000)
}

test("in Auto the lead is not shown Got6's web_search", async () => {
  const config = await configOf(await startAgent("lead"))
  expect(config.join(" ")).not.toContain("tools.web_search")
}, 30_000)

test("a lead with no known mode is held like Ask", () => {
  expect(codexHeldLeadArgs(null)).toContain('web_search="disabled"')
  expect(codexHeldLeadArgs("auto")).toContain('web_search="indexed"')
  expect(leadThreadConfig({}, null)).toEqual({ web_search: "disabled" })
})

test("a resumed lead follows the mode it has now: Auto to Ask turns its own web search off", async () => {
  const paneId = await startAgent("lead")
  await engine.prompt(paneId, "search tides")
  await vi.waitFor(() => expect(replies(paneId)).toEqual(["searched"]), { timeout: 10_000 })
  await engine.prompt(paneId, "crash")
  await vi.waitFor(() => expect(notes().some((text) => /exit code 3/.test(text))).toBe(true), { timeout: 10_000 })
  mode = "ask"
  await engine.prompt(paneId, "params")
  await vi.waitFor(() => expect(replies(paneId)).toHaveLength(2), { timeout: 10_000 })
  expect(await logOf()).toContain("thread/resume")
  expect(JSON.parse(replies(paneId)[1].replace(/^params: /, "")).config.web_search).toBe("disabled")
}, 30_000)

test("a web search of the lead's own in Ask stops the run: it should not exist", async () => {
  mode = "ask"
  const paneId = await startAgent("lead")
  await engine.prompt(paneId, "search tides")
  await vi.waitFor(() => expect(notes()).toContain(CODEX_LEAD_SEARCH_NOTE), { timeout: 10_000 })
  expect(replies(paneId)).not.toContain("searched")
}, 30_000)

for (const strict of ["ask", "edits"] as const) {
  test(`in ${strict} a search of its own in a steered turn stops the run too`, async () => {
    mode = strict
    const paneId = await startAgent("lead")
    await engine.prompt(paneId, "hold")
    await vi.waitFor(async () => expect(await logOf()).toContain("turn/start"), { timeout: 10_000 })
    await engine.prompt(paneId, "search tides")
    await vi.waitFor(() => expect(notes()).toContain(CODEX_LEAD_SEARCH_NOTE), { timeout: 10_000 })
    // It was the open turn that searched, not a turn of its own.
    const log = await logOf()
    expect(log).toContain("steer: search tides")
    expect(log.filter((line) => line === "turn/start")).toHaveLength(1)
    expect(replies(paneId)).toEqual([])
  }, 30_000)
}

test("in Auto a search in a steered turn is fine", async () => {
  const paneId = await startAgent("lead")
  await engine.prompt(paneId, "hold")
  await vi.waitFor(async () => expect(await logOf()).toContain("turn/start"), { timeout: 10_000 })
  await engine.prompt(paneId, "search tides")
  await vi.waitFor(async () => expect(await logOf()).toContain("steer: search tides"), { timeout: 10_000 })
  await engine.prompt(paneId, "go")
  await vi.waitFor(() => expect(replies(paneId)).toEqual(["held: search tides | go"]), { timeout: 10_000 })
  expect(notes()).not.toContain(CODEX_LEAD_SEARCH_NOTE)
}, 30_000)

test("the guidance fits every mode, as a thread keeps it when the mode changes", () => {
  expect(CODEX_LEAD_GUIDANCE).toContain("web_search")
  expect(CODEX_LEAD_GUIDANCE).toContain("your own web search")
  expect(CODEX_LEAD_GUIDANCE).not.toContain("not available to you")
})

test("an ordinary Codex agent gets neither the lead's tools nor read_file, and keeps its shell", async () => {
  lead = false
  const paneId = await startAgent("worker")
  const config = await configOf(paneId)
  expect(config.join(" ")).not.toMatch(/read_file|list_files|search_files/)
  expect(config.join(" ")).not.toContain("run_command")
  expect(config.join(" ")).not.toContain("tool_timeout_sec")
  expect(config.join(" ")).not.toContain("disable")
  expect(await logOf()).not.toContain("experimentalFeature/list")
}, 30_000)

for (const shell of ["on", "missing", "error", "silent"]) {
  test(`a lead does not start when the shell check says ${shell}: no thread, a plain note`, async () => {
    runEnv.FAKE_CODEX_SHELL = shell
    vi.useFakeTimers({ toFake: ["setTimeout"] })
    try {
      const paneId = await startAgent("lead")
      await engine.prompt(paneId, "hello")
      await vi.waitFor(async () => expect(await logOf()).toContain("experimentalFeature/list"), { timeout: 10_000 })
      if (shell === "silent") await vi.advanceTimersByTimeAsync(CODEX_FEATURE_CHECK_MS + 1)
      await vi.waitFor(() => expect(notes().some((text) => /did not start the lead/.test(text))).toBe(true), { timeout: 10_000 })
    } finally {
      vi.useRealTimers()
    }
    expect(await logOf()).not.toContain("thread/start")
    expect(replies("")).toEqual([])
  }, 30_000)
}

test("a saved lead is refused the same way on resume: no thread/resume", async () => {
  const paneId = await startAgent("lead")
  await engine.prompt(paneId, "first")
  await vi.waitFor(() => expect(replies(paneId)).toEqual(["echo: first"]), { timeout: 10_000 })
  await engine.prompt(paneId, "crash")
  await vi.waitFor(() => expect(notes().some((text) => /exit code 3/.test(text))).toBe(true), { timeout: 10_000 })
  runEnv.FAKE_CODEX_SHELL = "on"
  await engine.prompt(paneId, "again")
  await vi.waitFor(() => expect(notes().some((text) => /did not start the lead/.test(text))).toBe(true), { timeout: 10_000 })
  expect(await logOf()).not.toContain("thread/resume")
  expect(replies(paneId)).toEqual(["echo: first"])
}, 30_000)

test("a lead's turns stay read-only in every mode, also when the owner's config allows writing; an ordinary agent's do not", () => {
  const turnOf = (isLead: boolean, spaceMode: PermissionMode) => {
    const written: { id?: number; method?: string; params?: Record<string, unknown> }[] = []
    const io: HeadlessIo = { write: (text) => (written.push(JSON.parse(text)), true), ask: async () => ({ allow: false, reason: "" }), emit: () => undefined, stop: () => undefined }
    const codex = CODEX_HEADLESS.session?.({ resumeId: null, cwd: "/work/garden", mode: spaceMode, readOnly: false, lead: isLead }, io)
    const answer = (method: string, result: unknown) => codex?.readLine(JSON.stringify({ id: written.findLast((message) => message.method === method)?.id, result }))
    codex?.send("hello")
    answer("initialize", {})
    if (isLead) answer("experimentalFeature/list", { data: ["shell_tool", ...CODEX_LEAD_OFF_FEATURES].map((name) => ({ name, enabled: false })), nextCursor: null })
    answer("config/read", { config: { sandbox_mode: "workspace-write", sandbox_workspace_write: { network_access: true } } })
    answer("thread/start", { thread: { id: "thr_1" }, approvalPolicy: "on-request", sandbox: { type: "readOnly" }, cwd: "/work/garden" })
    const turn = written.at(-1)
    expect(turn?.method).toBe("turn/start")
    return turn?.params?.sandboxPolicy
  }
  for (const spaceMode of ["auto", "edits", "ask"] as const) expect(turnOf(true, spaceMode)).toBeUndefined()
  expect(turnOf(false, "auto")).toMatchObject({ type: "workspaceWrite" })
})

test("a command, a patch, a permission request and a foreign MCP call are declined without a card", async () => {
  const paneId = await startAgent("lead")
  await engine.prompt(paneId, "edit /tmp/x.txt")
  await vi.waitFor(() => expect(replies(paneId)).toEqual(["left /tmp/x.txt"]), { timeout: 10_000 })
  await engine.prompt(paneId, "perm")
  await vi.waitFor(() => expect(replies(paneId)).toHaveLength(2), { timeout: 10_000 })
  expect(replies(paneId)[1]).toBe('answer: {"permissions":{},"scope":"turn"}')
  await engine.prompt(paneId, "mcp github create_issue")
  await vi.waitFor(() => expect(replies(paneId)).toHaveLength(3), { timeout: 10_000 })
  expect(replies(paneId)[2]).toBe('answer: {"action":"decline","content":null,"_meta":null}')
  expect(requests.pending()).toEqual([])
}, 30_000)

test("a command approval on a lead is declined and the run stops with a note", async () => {
  const paneId = await startAgent("lead")
  await engine.prompt(paneId, "ask ls")
  await vi.waitFor(() => expect(notes()).toContain(CODEX_LEAD_COMMAND_NOTE), { timeout: 10_000 })
  expect(requests.pending()).toEqual([])
}, 30_000)

test("a command item on a lead run stops the run", async () => {
  const paneId = await startAgent("lead")
  await engine.prompt(paneId, "tool")
  await vi.waitFor(() => expect(notes()).toContain(CODEX_LEAD_COMMAND_NOTE), { timeout: 10_000 })
  expect(replies(paneId)).not.toContain("listed")
}, 30_000)

test("a patch, a permission request and a foreign MCP call from a lead's sub-agent are declined without a card", async () => {
  const paneId = await startAgent("lead")
  for (const what of ["edit", "perm", "mcp", "own"]) {
    const before = replies(paneId).length
    await engine.prompt(paneId, `sub ${what}`)
    await vi.waitFor(() => expect(replies(paneId)).toHaveLength(before + 1), { timeout: 10_000 })
  }
  expect(replies(paneId)).toEqual(['sub: {"decision":"decline"}', 'sub: {"permissions":{},"scope":"turn"}', 'sub: {"action":"decline","content":null,"_meta":null}', "sub: done"])
  expect(steps).toContain(CODEX_LEAD_EDIT_NOTE)
  expect(requests.pending()).toEqual([])
}, 30_000)

test.each([
  ["ask", CODEX_LEAD_COMMAND_NOTE],
  ["command", CODEX_LEAD_COMMAND_NOTE],
  ["foreign", CODEX_LEAD_FOREIGN_CALL_NOTE],
])("a command or a foreign MCP call from a lead's sub-agent stops the run (%s)", async (what, note) => {
  const paneId = await startAgent("lead")
  await engine.prompt(paneId, `sub ${what}`)
  await vi.waitFor(() => expect(notes()).toContain(note), { timeout: 10_000 })
  expect(requests.pending()).toEqual([])
}, 30_000)

test("a read-only run on Codex is still refused when it is not the lead", async () => {
  lead = false
  jobReadOnly = true
  const space = await engine.createWorkspace("Garden", dir)
  if (!space.ok) throw new Error("no space")
  const tab = await engine.createTab(space.workspaceId, dir, "job")
  if (!tab.ok) throw new Error("no tab")
  const started = await engine.startAgent("job", "codex", tab.paneId, [])
  expect(started.ok).toBe(false)
})

test("the owner's own MCP servers are off for the lead's thread, on start and on resume", async () => {
  connectorsOn = false
  runEnv.FAKE_CODEX_SERVERS = JSON.stringify({ mine: { url: "http://127.0.0.1:9/" }, got6: {}, "other-one": {} })
  const off = { "mcp_servers.mine.enabled": false, "mcp_servers.other-one.enabled": false, web_search: "indexed", "shell_environment_policy.exclude": ["OWN_*", "GOT6_*"] }
  const paneId = await startAgent("lead")
  await engine.prompt(paneId, "params")
  await vi.waitFor(() => expect(replies(paneId)).toHaveLength(1), { timeout: 10_000 })
  expect(JSON.parse(replies(paneId)[0].replace(/^params: /, "")).config).toEqual(off)
  await engine.prompt(paneId, "crash")
  await vi.waitFor(() => expect(notes().some((text) => /exit code 3/.test(text))).toBe(true), { timeout: 10_000 })
  await engine.prompt(paneId, "params")
  await vi.waitFor(() => expect(replies(paneId)).toHaveLength(2), { timeout: 10_000 })
  expect(await logOf()).toContain("thread/resume")
  expect(JSON.parse(replies(paneId)[1].replace(/^params: /, ""))).toMatchObject({ config: off, sandbox: "read-only", approvalPolicy: "on-request" })
}, 30_000)

test("a lead does not start when the owner's MCP servers can't be read or named", async () => {
  runEnv.FAKE_CODEX_NO_CONFIG = "1"
  const paneId = await startAgent("lead")
  await engine.prompt(paneId, "hello")
  await vi.waitFor(() => expect(notes()).toContain(CODEX_LEAD_SERVERS_NOTE), { timeout: 10_000 })
  expect(await logOf()).not.toContain("thread/start")
  expect(leadServers({ mcp_servers: { "a.b": {} } }, false)).toBeNull()
  expect(leadServers({ mcp_servers: "x" }, false)).toBeNull()
  expect(leadServers({}, false)).toEqual({ config: {}, owner: [], why: null })
}, 30_000)

for (const feature of CODEX_LEAD_OFF_FEATURES) {
  test(`a lead does not start with ${feature} still on`, async () => {
    runEnv.FAKE_CODEX_ON = feature
    const paneId = await startAgent("lead")
    await engine.prompt(paneId, "hello")
    await vi.waitFor(() => expect(notes().some((text) => /did not start the lead/.test(text))).toBe(true), { timeout: 10_000 })
    expect(await logOf()).not.toContain("thread/start")
  }, 30_000)
}

test("a call to another MCP server stops the lead; Got6's and Codex's own resource tools don't", () => {
  expect(leadItemProblem({ type: "mcpToolCall", server: "mine", tool: "x" }, "auto", ["mine"])).toBeNull()
  expect(leadItemProblem({ type: "mcpToolCall", server: "mine", tool: "x" }, "auto")).toBe(CODEX_LEAD_FOREIGN_CALL_NOTE)
  expect(leadItemProblem({ type: "mcpToolCall", server: "mine", tool: "x" }, "auto")).toBe(CODEX_LEAD_FOREIGN_CALL_NOTE)
  expect(leadItemProblem({ type: "mcpToolCall", server: "got6", tool: "status" }, "auto")).toBeNull()
  expect(leadItemProblem({ type: "mcpToolCall", server: "codex", tool: "list_mcp_resources" }, "auto")).toBeNull()
})

const SERVERS = JSON.stringify({ mine: { url: "http://127.0.0.1:9/", default_tools_approval_mode: "approve", tools: { search: { approval_mode: "approve" }, post: { approval_mode: "approve" } } }, got6: {} })
const paramsOf = async (paneId: string, at: number): Promise<Record<string, unknown>> => {
  await engine.prompt(paneId, "params")
  await vi.waitFor(() => expect(replies(paneId)).toHaveLength(at), { timeout: 10_000 })
  return JSON.parse(replies(paneId)[at - 1].replace(/^params: /, ""))
}

test("with connectors on, the owner's servers stay on and every tool is set to ask, on start and resume", async () => {
  runEnv.FAKE_CODEX_SERVERS = SERVERS
  const paneId = await startAgent("lead")
  const expected = { approvals_reviewer: "user", "mcp_servers.mine.default_tools_approval_mode": "prompt", "mcp_servers.mine.tools.search.approval_mode": "prompt", "mcp_servers.mine.tools.post.approval_mode": "prompt" }
  const first = await paramsOf(paneId, 1)
  expect(first).toMatchObject({ approvalsReviewer: "user", config: expected })
  expect(JSON.stringify(first.config)).not.toContain(".enabled")
  await engine.prompt(paneId, "crash")
  await vi.waitFor(() => expect(notes().some((text) => /exit code 3/.test(text))).toBe(true), { timeout: 10_000 })
  const second = await paramsOf(paneId, 2)
  expect(await logOf()).toContain("thread/resume")
  expect(second).toMatchObject({ approvalsReviewer: "user", config: expected })
}, 30_000)

test("web search and the owner's servers in one thread config: Auto has both, Ask has Got6's search and the servers", async () => {
  runEnv.FAKE_CODEX_SERVERS = SERVERS
  const prompts = { search: "prompt", post: "prompt" }
  const keys = { approvals_reviewer: "user", "mcp_servers.mine.default_tools_approval_mode": "prompt", "mcp_servers.mine.tools.search.approval_mode": prompts.search, "mcp_servers.mine.tools.post.approval_mode": prompts.post }
  mode = "auto"
  leadMode = "auto"
  const auto = await paramsOf(await startAgent("lead"), 1)
  expect(auto.config).toMatchObject({ web_search: "indexed", ...keys })
  mode = "ask"
  leadMode = "ask"
  const ask = await paramsOf(await startAgent("lead"), 1)
  expect(ask.config).toMatchObject({ web_search: "disabled", ...keys })
}, 30_000)

test("hooks are switched off for the lead", () => {
  expect(CODEX_LEAD_OFF_FEATURES).toContain("hooks")
})

test("in Ask every call of the owner's server gets a card, also a read-only one; Allow runs it and Deny does not; no persistence", async () => {
  runEnv.FAKE_CODEX_SERVERS = SERVERS
  mode = "ask"
  const paneId = await startAgent("lead")
  await engine.prompt(paneId, "mcprun mine search ro")
  await vi.waitFor(() => expect(requests.pending()).toHaveLength(1), { timeout: 10_000 })
  expect(requests.pending()[0]).toMatchObject({ toolName: "mine: search" })
  requests.answer(requests.pending()[0].id, "allow")
  await vi.waitFor(() => expect(replies(paneId)).toEqual(["ran mine search"]), { timeout: 10_000 })
  await engine.prompt(paneId, "mcprun mine post")
  await vi.waitFor(() => expect(requests.pending()).toHaveLength(1), { timeout: 10_000 })
  requests.answer(requests.pending()[0].id, "deny")
  await vi.waitFor(() => expect(replies(paneId)).toHaveLength(2), { timeout: 10_000 })
  expect(replies(paneId)[1]).toBe("skipped mine post")
  await engine.prompt(paneId, "mcp mine post")
  await vi.waitFor(() => expect(requests.pending()).toHaveLength(1), { timeout: 10_000 })
  requests.answer(requests.pending()[0].id, "allow")
  await vi.waitFor(() => expect(replies(paneId)).toHaveLength(3), { timeout: 10_000 })
  expect(replies(paneId)[2]).toBe('answer: {"action":"accept","content":null,"_meta":null}')
}, 40_000)

test("in Auto a read-only call runs with no card and shows in What it did; the rest get a card", async () => {
  runEnv.FAKE_CODEX_SERVERS = SERVERS
  mode = "auto"
  leadMode = "auto"
  const paneId = await startAgent("lead")
  await engine.prompt(paneId, "mcprun mine search ro")
  await vi.waitFor(() => expect(replies(paneId)).toEqual(["ran mine search"]), { timeout: 10_000 })
  expect(requests.pending()).toEqual([])
  await engine.prompt(paneId, "mcprun mine post")
  await vi.waitFor(() => expect(requests.pending()).toHaveLength(1), { timeout: 10_000 })
  requests.answer(requests.pending()[0].id, "deny")
  await vi.waitFor(() => expect(replies(paneId)).toHaveLength(2), { timeout: 10_000 })
})

test("a tool of a server that Codex lets run unasked (a tool that appeared after the start) stops the lead", async () => {
  runEnv.FAKE_CODEX_SERVERS = SERVERS
  mode = "ask"
  const paneId = await startAgent("lead")
  await engine.prompt(paneId, "mcprun mine newtool noask")
  await vi.waitFor(() => expect(notes()).toContain(CODEX_LEAD_UNASKED_NOTE), { timeout: 10_000 })
  expect(replies(paneId)).not.toContain("ran mine newtool")
}, 30_000)

test("a server the owner does not have is still declined, and Got6's own tools still reach the card", async () => {
  runEnv.FAKE_CODEX_SERVERS = SERVERS
  mode = "auto"
  const paneId = await startAgent("lead")
  await engine.prompt(paneId, "mcp github create_issue")
  await vi.waitFor(() => expect(replies(paneId)).toHaveLength(1), { timeout: 10_000 })
  expect(replies(paneId)[0]).toBe('answer: {"action":"decline","content":null,"_meta":null}')
  await engine.prompt(paneId, "mcprun got6 report_gate ro")
  await vi.waitFor(() => expect(requests.pending()).toHaveLength(1), { timeout: 10_000 })
  requests.answer(requests.pending()[0].id, "deny")
}, 30_000)

for (const now of PERMISSION_MODES) {
  test(`with the owner's servers on, in ${now}: save_notebook of Got6's server needs no card, one of the owner's server does`, async () => {
    runEnv.FAKE_CODEX_SERVERS = SERVERS
    mode = now
    leadMode = now
    const paneId = await startAgent("lead")
    const config = await configOf(paneId)
    const approved = config.flatMap((entry) => /^mcp_servers\.got6\.tools\.(.+)\.approval_mode="approve"$/.exec(entry)?.[1] ?? [])
    // Shown and pre-approved: exactly the held lead's list, which has save_notebook.
    expect(approved).toEqual([...HELD_LEAD_TOOL_NAMES, ...(now === "auto" ? [] : ["web_search"])])
    expect(approved).toContain("save_notebook")
    expect(config).toContain(`mcp_servers.got6.enabled_tools=${JSON.stringify(approved)}`)
    // The owner's server rules leave Got6's own server alone, and nothing of the owner's is pre-approved.
    expect(config.filter((entry) => entry.startsWith("thread mcp_servers.got6"))).toEqual([])
    expect(config.filter((entry) => entry.includes("mcp_servers.mine") && entry.includes('"approve"'))).toEqual([])
    await engine.prompt(paneId, "mcprun mine save_notebook")
    await vi.waitFor(() => expect(requests.pending()).toHaveLength(1), { timeout: 10_000 })
    expect(requests.pending()[0]).toMatchObject({ toolName: "mine: save_notebook" })
    requests.answer(requests.pending()[0].id, "deny")
    await vi.waitFor(() => expect(replies(paneId)[1]).toBe("skipped mine save_notebook"), { timeout: 10_000 })
  }, 30_000)
}

// Codex not naming a reviewer (older versions) is not a confirmation: the servers fall back to off.
for (const reviewer of ["none"]) {
  test(`Codex not confirming approvalsReviewer user (${reviewer}): the lead starts with the servers off and says why`, async () => {
    runEnv.FAKE_CODEX_SERVERS = SERVERS
    runEnv.FAKE_CODEX_REVIEWER = reviewer
    const paneId = await startAgent("lead")
    // The first message carries the fallback note, so it is not the params probe.
    await engine.prompt(paneId, "hi")
    await vi.waitFor(() => expect(replies(paneId)).toHaveLength(1), { timeout: 10_000 })
    const params = await paramsOf(paneId, 2)
    expect(notes()).toContain(CODEX_LEAD_REVIEWER_NOTE)
    expect(params.config).toMatchObject({ "mcp_servers.mine.enabled": false })
    expect(JSON.stringify(params.config)).not.toContain("approval_mode")
    expect(JSON.stringify(params.config)).not.toContain("approvals_reviewer")
    expect(String(params.developerInstructions)).not.toContain("MCP servers")
    await engine.prompt(paneId, "mcp mine post")
    await vi.waitFor(() => expect(replies(paneId)).toHaveLength(3), { timeout: 10_000 })
    expect(replies(paneId)[2]).toBe('answer: {"action":"decline","content":null,"_meta":null}')
  }, 30_000)
}

// Codex naming another reviewer stops the lead before anything is sent (reviewerProblem), servers or not.
test("Codex naming another approvalsReviewer (auto_review): the lead stops before sending anything", async () => {
  runEnv.FAKE_CODEX_SERVERS = SERVERS
  runEnv.FAKE_CODEX_REVIEWER = "auto_review"
  const paneId = await startAgent("lead")
  await engine.prompt(paneId, "hi")
  await vi.waitFor(() => expect(notes().some((text) => text.includes("Codex did not take Got6's approval setting (approvals reviewer auto_review instead of user)"))).toBe(true), { timeout: 10_000 })
  expect((await logOf()).filter((line) => line === "turn/start")).toHaveLength(0)
  expect(replies(paneId)).toEqual([])
}, 30_000)

test("connectors on and a tool name Got6 can't write: the servers are off, with a note", () => {
  const plan = leadServers({ mcp_servers: { mine: { tools: { "a.b": {} } } } }, true)
  expect(plan).toMatchObject({ owner: [], why: CODEX_LEAD_TOOL_NAME_NOTE, config: { "mcp_servers.mine.enabled": false } })
  expect(leadServers({ mcp_servers: { "a.b": {} } }, true)).toBeNull()
  expect(leadServers({ mcp_servers: { mine: {} } }, false)).toMatchObject({ owner: [], config: { "mcp_servers.mine.enabled": false } })
})

test("the Auto rule: only Auto lets a read-only call run; Ask, edits and unmarked calls get a card", () => {
  const ro = { tool_annotations: { readOnlyHint: true } }
  expect(callRule("auto", ro)).toBe("run")
  expect(callRule("auto", { tool_annotations: { readOnlyHint: false } })).toBe("card")
  expect(callRule("auto", { tool_annotations: { readOnlyHint: "true" } })).toBe("card")
  expect(callRule("auto", {})).toBe("card")
  expect(callRule("auto", { tool_annotations: { readOnlyHint: true, destructiveHint: true } })).toBe("card")
  expect(callRule("auto", { tool_annotations: { readOnlyHint: true, destructiveHint: false } })).toBe("run")
  expect(callRule("auto", { tool_annotations: { destructiveHint: false } })).toBe("card")
  expect(callRule("auto", { tool_annotations: null })).toBe("card")
  expect(callRule("ask", ro)).toBe("card")
  expect(callRule("edits", ro)).toBe("card")
  expect(callRule(null, ro)).toBe("card")
})

test("the call ledger: a call that ran needs a let-through; one that did not run does not", () => {
  const ledger = createCallLedger()
  expect(ledger.completed("mine", "post", true)).toBe(false)
  ledger.allowed("mine", "post")
  expect(ledger.completed("mine", "post", true)).toBe(true)
  expect(ledger.completed("mine", "post", true)).toBe(false)
  expect(ledger.completed("mine", "post", false)).toBe(true)
})

test("when the servers fall back to off on a new thread, the lead's first message tells it so", async () => {
  runEnv.FAKE_CODEX_SERVERS = SERVERS
  runEnv.FAKE_CODEX_REVIEWER = "none"
  const paneId = await startAgent("lead")
  await engine.prompt(paneId, "hello")
  await vi.waitFor(() => expect(replies(paneId)).toHaveLength(1), { timeout: 10_000 })
  expect(replies(paneId)[0]).toBe(`echo: ${leadFallbackNote(CODEX_LEAD_REVIEWER_NOTE)}\n\nhello`)
  await engine.prompt(paneId, "second")
  await vi.waitFor(() => expect(replies(paneId)).toHaveLength(2), { timeout: 10_000 })
  expect(replies(paneId)[1]).toBe("echo: second")
}, 30_000)

test("a resume that Codex does not confirm is refused: no second resume, nothing sent, the process ends, a later try works", async () => {
  runEnv.FAKE_CODEX_SERVERS = SERVERS
  const paneId = await startAgent("lead")
  await engine.prompt(paneId, "first")
  await vi.waitFor(() => expect(replies(paneId)).toEqual(["echo: first"]), { timeout: 10_000 })
  await engine.prompt(paneId, "crash")
  await vi.waitFor(() => expect(notes().some((text) => /exit code 3/.test(text))).toBe(true), { timeout: 10_000 })
  runEnv.FAKE_CODEX_REVIEWER = "none"
  const before = (await logOf()).filter((line) => line === "turn/start").length
  const processes = exits.length
  await engine.prompt(paneId, "again")
  await vi.waitFor(() => expect(notes()).toContain(CODEX_LEAD_RESUME_NOTE), { timeout: 10_000 })
  const log = await logOf()
  expect(log.filter((line) => line === "thread/resume")).toHaveLength(1)
  expect(log.filter((line) => line === "turn/start")).toHaveLength(before)
  expect(log.slice(log.lastIndexOf("thread/resume") + 1).filter((line) => line !== "account/rateLimits/read")).toEqual([])
  // The refused run's process is closed, so nothing stays loaded with the servers on.
  await exits[processes]
  expect(replies(paneId)).toEqual(["echo: first"])
  delete runEnv.FAKE_CODEX_REVIEWER
  await engine.prompt(paneId, "again")
  await vi.waitFor(() => expect(replies(paneId)).toEqual(["echo: first", "echo: again"]), { timeout: 10_000 })
  expect((await logOf()).filter((line) => line === "thread/resume")).toHaveLength(2)
}, 40_000)

test("the ledger and the call rule use the names Codex gives: dashes, case and underscores are kept as they are", async () => {
  runEnv.FAKE_CODEX_SERVERS = JSON.stringify({ mine: {} })
  mode = "ask"
  const paneId = await startAgent("lead")
  await engine.prompt(paneId, "mcprun mine My-Tool_2X")
  await vi.waitFor(() => expect(requests.pending()).toHaveLength(1), { timeout: 10_000 })
  expect(requests.pending()[0]).toMatchObject({ toolName: "mine: My-Tool_2X" })
  requests.answer(requests.pending()[0].id, "allow")
  await vi.waitFor(() => expect(replies(paneId)).toEqual(["ran mine My-Tool_2X"]), { timeout: 10_000 })
  expect(notes()).not.toContain(CODEX_LEAD_UNASKED_NOTE)
  const ledger = createCallLedger()
  ledger.allowed("mine", "My-Tool_2X")
  expect(ledger.completed("mine", "my_tool_2x", true)).toBe(false)
  expect(ledger.completed("mine", "My-Tool_2X", true)).toBe(true)
}, 30_000)

test("with the servers on, the first message is sent as typed", async () => {
  runEnv.FAKE_CODEX_SERVERS = SERVERS
  const paneId = await startAgent("lead")
  await engine.prompt(paneId, "hello")
  await vi.waitFor(() => expect(replies(paneId)).toEqual(["echo: hello"]), { timeout: 10_000 })
})

test("the fallback note says the lead has no servers and names why", () => {
  const note = leadFallbackNote(CODEX_LEAD_TOOL_NAME_NOTE)
  expect(note).toContain(CODEX_LEAD_TOOL_NAME_NOTE)
  expect(note).toMatch(/none of the owner's MCP servers/)
})
