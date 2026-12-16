import { mkdtemp, readdir, readFile, rm, stat, writeFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { afterEach, beforeEach, expect, test, vi } from "vitest"
import { CODEX_HEADLESS, CODEX_LOST_CONTEXT_NOTE } from "../../src/server/engine/codex/codexAppServer.js"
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
import { CODEX_LEAD_SERVERS_NOTE } from "../../src/server/engine/codex/codexLead.js"
import { openAccountsStore } from "../../src/server/usage/accountsStore.js"
import { accountStatusRun, adapterFor } from "../../src/server/engine/adapters.js"
import { agentGuidance } from "../../src/shared/agentGuidance.js"
import type { ActivityStep } from "../../src/shared/activity.js"
import type { PermissionMode } from "../../src/shared/permissionMode.js"

// Codex accounts against the fake: each run's CODEX_HOME, resumes that stay on their account, and the held lead on an account. The whole process engine against a fake `codex app-server` (a node script, never the real CLI).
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
let accounts: ReturnType<typeof openAccountsStore>
let runs = 0
// Added to each run's environment; a test may set the fake's switches here.
const runEnv: Record<string, string> = {}

beforeEach(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), "got6-fake-codex-acct-"))
  accounts = openAccountsStore({ dir, enabled: () => true, followsSession: (kind) => kind === "codex" })
  runs = 0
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
    runs += 1
    const proc = spawnOwnedProcess(command, args, cwd, env)
    exits.push(new Promise((resolve) => proc.onExit(() => resolve())))
    return proc
  }
  sessions = createMemoryEngineSessions()
  const activity = { record: (_pane: string, _cwd: string, step: ActivityStep) => void steps.push("text" in step ? (step.text ?? "") : ""), ended: () => undefined, endTurn: () => "turn" }
  engine = createProcessEngine({ leadOf: () => lead, jobLimitsOf: () => (lead || jobReadOnly ? { mode: "ask", readOnly: true } : null), activity, sessions, spaces: createMemoryEngineSpaces(), events, spawn, headlessFor: (kind) => (kind === "codex" ? FAKE_HEADLESS : null), permissions: host, permissionModeOf: () => mode, env: runEnv, accountOf: (run) => accounts.folderFor(run) })
})

afterEach(async () => {
  await accounts.settled()
  const snapshot = await engine.snapshot()
  for (const space of snapshot?.spaces ?? []) await engine.closeWorkspace(space.id)
  await Promise.all(exits)
  requests.cancelAll()
  await accounts.settled()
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
  runEnv.FAKE_CODEX_HOMES = "1"
  lead = false
})

const homeOf = async (paneId: string): Promise<string> => {
  const before = replies(paneId).length
  const result = await engine.prompt(paneId, "home")
  if (!result.ok) throw new Error(result.detail)
  await vi.waitFor(() => expect(replies(paneId)).toHaveLength(before + 1), { timeout: 10_000 })
  return replies(paneId)[before]!.replace(/^home: /, "")
}

async function newAccount(label: string, config?: unknown): Promise<{ id: string; folder: string }> {
  const account = await accounts.add("codex", label)
  if (!account) throw new Error("no account")
  const folder = accounts.folderOf("codex", account.id)!
  if (config !== undefined) await writeFile(path.join(folder, "fake-config.json"), JSON.stringify(config))
  return { id: account.id, folder }
}

async function crash(paneId: string): Promise<void> {
  await engine.prompt(paneId, "crash")
  await vi.waitFor(() => expect(notes().some((text) => /exit code 3/.test(text))).toBe(true), { timeout: 10_000 })
  await Promise.all(exits)
  await new Promise((resolve) => setTimeout(resolve, 50))
}

const agentKey = (paneId: string) => ({ paneId, name: "fixer" })

async function startOn(accountId: string | null, name = "fixer"): Promise<string> {
  const space = await engine.createWorkspace("Garden", dir)
  if (!space.ok) throw new Error("no space")
  const tab = await engine.createTab(space.workspaceId, dir, name)
  if (!tab.ok) throw new Error("no tab")
  await accounts.setAgent({ paneId: tab.paneId, name }, "codex", accountId)
  expect(await engine.startAgent(name, "codex", tab.paneId, [])).toEqual({ ok: true })
  return tab.paneId
}

test("a run on an account has CODEX_HOME set to its own clean folder; the usual login has none added", async () => {
  const work = await newAccount("Work")
  expect(await readdir(work.folder)).toEqual([])
  const onWork = await startOn(work.id)
  expect(await homeOf(onWork)).toBe(work.folder)
  const usual = await startOn(null, "other")
  expect(await homeOf(usual)).toBe(process.env.CODEX_HOME ?? "none")
})

test("a restart or resume stays on the account, also after the space and the default moved to another", async () => {
  const work = await newAccount("Work")
  const side = await newAccount("Side")
  const paneId = await startOn(work.id)
  expect(await homeOf(paneId)).toBe(work.folder)
  await accounts.setDefault("codex", side.id)
  const space = (await engine.snapshot())!.spaces[0]!
  await accounts.setSpace({ id: space.id, label: space.label }, "codex", side.id)
  await crash(paneId)
  // The restart resumes the thread: it only exists in Work's folder.
  expect(await homeOf(paneId)).toBe(work.folder)
  expect(await logOf()).toContain("thread/resume")
  expect(notes()).not.toContain(CODEX_LOST_CONTEXT_NOTE)
  expect(accounts.startedAccount(agentKey(paneId), "codex")?.id).toBe(work.id)
}, 30_000)

// As #161 did for Claude: the usual login is its own folder, never the default account's, once the default moved.
test("an agent on the usual login keeps reading the usual login after the default moves to an account", async () => {
  const work = await newAccount("Work")
  const paneId = await startOn(null)
  const usual = process.env.CODEX_HOME ?? "none"
  expect(await homeOf(paneId)).toBe(usual)
  await accounts.setDefault("codex", work.id)
  // Its restart, the folder its lead search would get, its history and its sign-in check: the usual login.
  await crash(paneId)
  expect(await homeOf(paneId)).toBe(usual)
  expect(engine.accountFolderOf(paneId)).toBeNull()
  const agent = { paneId, name: "fixer" }
  expect(accounts.startedAccount(agent, "codex")).toBeNull()
  expect(adapterFor("codex")?.transcriptRef?.("thread-1", accounts.startedAccount(agent, "codex")?.id)).toBe("codex:thread-1")
  expect(accountStatusRun("codex", null)?.env).toEqual({})
  expect(accountStatusRun("codex", work.folder)?.env).toEqual({ CODEX_HOME: work.folder })
}, 30_000)

test("a resume on a removed account still works; after its login data is deleted it is refused and starts nothing", async () => {
  const work = await newAccount("Work")
  const paneId = await startOn(work.id)
  expect(await homeOf(paneId)).toBe(work.folder)
  await crash(paneId)
  await accounts.remove("codex", work.id)
  expect(await homeOf(paneId)).toBe(work.folder)
  await crash(paneId)
  await accounts.deleteLoginData("codex", work.id)
  const before = runs
  const result = await engine.prompt(paneId, "home")
  expect(result).toMatchObject({ ok: false, detail: expect.stringContaining("login was deleted") })
  expect(runs).toBe(before)
  expect(notes()).not.toContain(CODEX_LOST_CONTEXT_NOTE)
}, 30_000)

test("a fresh session (a handover) takes the account decided now, and keeps it from then on", async () => {
  const work = await newAccount("Work")
  const side = await newAccount("Side")
  const paneId = await startOn(work.id)
  expect(await homeOf(paneId)).toBe(work.folder)
  await accounts.setDefault("codex", side.id)
  await accounts.setAgent(agentKey(paneId), "codex", null)
  expect(await engine.startFresh?.(paneId, dir)).toMatchObject({ ok: true })
  expect(await homeOf(paneId)).toBe(side.folder)
  await accounts.setDefault("codex", work.id)
  await crash(paneId)
  expect(await homeOf(paneId)).toBe(side.folder)
}, 30_000)

test("the held lead on an account keeps every limit, and only the account's own MCP servers are set to ask", async () => {
  runEnv.FAKE_CODEX_SERVERS = JSON.stringify({ owners: { url: "http://127.0.0.1:9/" } })
  const work = await newAccount("Work", { mcp_servers: { mine: { url: "http://127.0.0.1:9/" }, got6: {}, third: {} } })
  await accounts.setDefault("codex", work.id)
  lead = true
  const paneId = await startOn(null, "lead")
  const config = await configOf(paneId)
  expect(config).toContain('sandbox_mode="read-only"')
  expect(config).toContain('approval_policy="on-request"')
  expect(config).toContain('web_search="disabled"')
  const log = await logOf()
  expect(log.indexOf("experimentalFeature/list")).toBeLessThan(log.indexOf("thread/start"))
  await engine.prompt(paneId, "params")
  await vi.waitFor(() => expect(replies(paneId)).toHaveLength(2), { timeout: 10_000 })
  const params = JSON.parse(replies(paneId)[1]!.replace(/^params: /, ""))
  // "Lead uses my connectors" is on by default: the account's servers stay, every tool set to ask (#153).
  expect(params.config).toMatchObject({ "mcp_servers.mine.default_tools_approval_mode": "prompt", "mcp_servers.third.default_tools_approval_mode": "prompt" })
  expect(JSON.stringify(params.config)).not.toContain("mcp_servers.owners.")
  expect(params).toMatchObject({ sandbox: "read-only", approvalPolicy: "on-request" })
  expect(await homeOf(paneId)).toBe(work.folder)
  // The lead's web search is given the folder its running process started on; none while nothing runs.
  expect(engine.accountFolderOf(paneId)).toBe(work.folder)
  // The restart keeps every limit on the same account.
  await crash(paneId)
  expect(engine.accountFolderOf(paneId)).toBeUndefined()
  await engine.prompt(paneId, "params")
  await vi.waitFor(() => expect(replies(paneId)).toHaveLength(4), { timeout: 10_000 })
  expect(engine.accountFolderOf(paneId)).toBe(work.folder)
  expect(JSON.parse(replies(paneId)[3]!.replace(/^params: /, ""))).toMatchObject({ sandbox: "read-only", approvalPolicy: "on-request", config: { "mcp_servers.mine.default_tools_approval_mode": "prompt" } })
}, 40_000)

test("the held lead does not start on an account whose MCP servers cannot be read, or whose shell is on", async () => {
  const broken = await newAccount("Broken", { mcp_servers: "x" })
  await accounts.setDefault("codex", broken.id)
  lead = true
  const paneId = await startOn(null, "lead")
  await engine.prompt(paneId, "hello")
  await vi.waitFor(() => expect(notes()).toContain(CODEX_LEAD_SERVERS_NOTE), { timeout: 10_000 })
  expect(await logOf()).not.toContain("thread/start")
}, 30_000)

test("the held lead does not start on an account with the shell on", async () => {
  runEnv.FAKE_CODEX_SHELL = "on"
  const work = await newAccount("Work", { mcp_servers: {} })
  await accounts.setDefault("codex", work.id)
  lead = true
  const paneId = await startOn(null, "lead")
  await engine.prompt(paneId, "hello")
  await vi.waitFor(() => expect(notes().some((text) => /did not start the lead/.test(text))).toBe(true), { timeout: 10_000 })
  expect(await logOf()).not.toContain("thread/start")
}, 30_000)

test("the folder Got6 makes for an account is the owner's alone", async () => {
  if (process.platform === "win32") return
  const work = await newAccount("Work")
  expect((await stat(work.folder)).mode & 0o077).toBe(0)
})
