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
import { CODEX_FEATURE_CHECK_MS, CODEX_LEAD_COMMAND_NOTE, CODEX_LEAD_EDIT_NOTE, CODEX_LEAD_FOREIGN_CALL_NOTE, CODEX_LEAD_GUIDANCE, CODEX_LEAD_OFF_FEATURES, CODEX_LEAD_SEARCH_NOTE, CODEX_LEAD_SERVERS_NOTE, codexHeldLeadArgs, leadItemProblem, leadServersOff, leadThreadConfig } from "../../src/server/engine/codex/codexLead.js"
import { agentGuidance } from "../../src/shared/agentGuidance.js"
import type { ActivityStep } from "../../src/shared/activity.js"
import type { PermissionMode } from "../../src/shared/permissionMode.js"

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
  steps = []
  for (const key of Object.keys(runEnv)) delete runEnv[key]
  const spawn = (command: string, args: readonly string[], cwd: string, env?: Readonly<Record<string, string>>): OwnedProcess => {
    const proc = spawnOwnedProcess(command, args, cwd, env)
    exits.push(new Promise((resolve) => proc.onExit(() => resolve())))
    return proc
  }
  sessions = createMemoryEngineSessions()
  const activity = { record: (_pane: string, _cwd: string, step: ActivityStep) => void steps.push("text" in step ? (step.text ?? "") : ""), ended: () => undefined, endTurn: () => "turn" }
  engine = createProcessEngine({ leadOf: () => lead, jobLimitsOf: () => (lead || jobReadOnly ? { mode: "ask", readOnly: true } : null), activity, sessions, spaces: createMemoryEngineSpaces(), events, spawn, headlessFor: (kind) => (kind === "codex" ? FAKE_HEADLESS : null), permissions: host, permissionModeOf: () => mode, leadModeOf: () => mode, env: runEnv })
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
  expect(leadServersOff({ mcp_servers: { "a.b": {} } })).toBeNull()
  expect(leadServersOff({ mcp_servers: "x" })).toBeNull()
  expect(leadServersOff({})).toEqual({})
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
  expect(leadItemProblem({ type: "mcpToolCall", server: "mine", tool: "x" }, "auto")).toBe(CODEX_LEAD_FOREIGN_CALL_NOTE)
  expect(leadItemProblem({ type: "mcpToolCall", server: "got6", tool: "status" }, "auto")).toBeNull()
  expect(leadItemProblem({ type: "mcpToolCall", server: "codex", tool: "list_mcp_resources" }, "auto")).toBeNull()
})
