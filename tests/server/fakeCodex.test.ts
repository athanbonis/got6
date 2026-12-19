import { kitTemplatesDir } from "../../src/server/kit/kitAssets.js"
import { readdir, readFile, rm } from "node:fs/promises"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { afterEach, beforeEach, expect, test, vi } from "vitest"
import { CODEX_HEADLESS, CODEX_NO_GUIDANCE_NOTE, CODEX_SIGN_IN_NOTE } from "../../src/server/engine/codex/codexAppServer.js"
import { createMemoryEngineEvents, type EngineEvent } from "../../src/server/engine/engineEvents.js"
import { trackEngineHelpers } from "../../src/server/engine/engineReplies.js"
import { createMemoryEngineSessions, createMemoryEngineSpaces, type EngineSessions } from "../../src/server/engine/engineSessions.js"
import type { HeadlessAgent } from "../../src/server/engine/headless.js"
import { spawnOwnedProcess, type OwnedProcess } from "../../src/server/engine/ownedProcess.js"
import { createPermissionHost } from "../../src/server/permissions/permissionHost.js"
import { createPermissionRequests, type PermissionRequests } from "../../src/server/permissions/permissions.js"
import { createProcessEngine, type ProcessEngine } from "../../src/server/engine/processEngine.js"
import { createSubagentTracker } from "../../src/server/engine/subagents.js"
import { AGENT_TOOL_NAMES, PRE_ALLOWED_AGENT_TOOLS } from "../../src/server/engine/toolNames.js"
import { UNKNOWN_REQUEST_NOTE } from "../../src/server/engine/codex/codexAppServer.js"
import { agentGuidance } from "../../src/shared/agentGuidance.js"
import type { ActivityStep } from "../../src/shared/activity.js"
import type { PermissionMode } from "../../src/shared/permissionMode.js"
import { tempDir } from "./tempDir.js"

// The whole process engine against a fake `codex app-server` (a node script, never the real CLI).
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
// Added to each run's environment; a test may set the fake's switches here.
const runEnv: Record<string, string> = {}

beforeEach(async () => {
  dir = await tempDir("got6-fake-codex-")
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
  steps = []
  for (const key of Object.keys(runEnv)) delete runEnv[key]
  const spawn = (command: string, args: readonly string[], cwd: string, env?: Readonly<Record<string, string>>): OwnedProcess => {
    const proc = spawnOwnedProcess(command, args, cwd, env)
    exits.push(new Promise((resolve) => proc.onExit(() => resolve())))
    return proc
  }
  sessions = createMemoryEngineSessions()
  const activity = { record: (_pane: string, _cwd: string, step: ActivityStep) => void steps.push("text" in step ? (step.text ?? "") : ""), ended: () => undefined, endTurn: () => "turn" }
  engine = createProcessEngine({ activity, sessions, spaces: createMemoryEngineSpaces(), events, spawn, headlessFor: (kind) => (kind === "codex" ? FAKE_HEADLESS : null), permissions: host, permissionModeOf: () => mode, env: runEnv })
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

test("a message starts a thread and comes back as one reply with usage and the plan's windows", async () => {
  const paneId = await startAgent("fixer", ["-c", 'model="gpt-6.2-sol"'])
  // Sent before the thread exists: it waits and goes once.
  expect(await engine.prompt(paneId, "hello")).toMatchObject({ ok: true })
  await vi.waitFor(() => expect(replies(paneId)).toEqual(["echo: hello"]), { timeout: 10_000 })
  const usage = pushed.find((event) => event.kind === "usage")
  expect(usage).toMatchObject({ modelId: "gpt-fake", costUsd: null, context: { size: 10000, inputTokens: 1000, outputTokens: 200 }, limits: { fiveHour: { usedPercentage: 42, resetsAt: 1900000000 }, sevenDay: { usedPercentage: 7, resetsAt: 1900500000 } } })
  expect(sessions.list()[0].sessionId).toMatch(/^thr-/)
  expect(pushed.at(-1)).toMatchObject({ kind: "status", status: "idle" })
}, 30_000)

test("the space's mode and the model reach codex as config overrides before app-server", async () => {
  mode = "ask"
  const paneId = await startAgent("fixer", ["-c", 'model="gpt-6.2-sol"'])
  await engine.prompt(paneId, "config")
  await vi.waitFor(() => expect(replies(paneId)[0]).toMatch(/^config: sandbox_mode="read-only" \| approval_policy="on-request" \| mcp_servers\.got6\.url=.* \| model="gpt-6\.2-sol" \| approvals_reviewer="user" \| thread /), { timeout: 10_000 })
}, 30_000)

test("a new codex thread is told Got6's base guidance after the owner's own instructions; a resume sends none and keeps the record", async () => {
  runEnv.FAKE_CODEX_OWNER_RULES = "Always write tests."
  const paneId = await startAgent("fixer")
  await engine.prompt(paneId, "instructions")
  const { base } = agentGuidance({ lead: false, pack: false, tools: ["report_steps", "attach_repo", "wait_for"], kitDir: kitTemplatesDir() })
  const told = `instructions: Always write tests.\n\n${base}`
  await vi.waitFor(() => expect(replies(paneId)).toEqual([told]), { timeout: 10_000 })
  expect(engine.guidanceSent(paneId)).toBe(base)
  await engine.stopRun(paneId)
  await engine.prompt(paneId, "instructions")
  await vi.waitFor(() => expect(replies(paneId)).toEqual([told, "instructions: none"]), { timeout: 10_000 })
  expect(engine.guidanceSent(paneId)).toBe(base)
}, 30_000)

test("when codex will not say what the owner's instructions are, Got6's are left out and the message still goes once", async () => {
  runEnv.FAKE_CODEX_NO_CONFIG = "1"
  const paneId = await startAgent("fixer")
  await engine.prompt(paneId, "instructions")
  await vi.waitFor(() => expect(replies(paneId)).toEqual(["instructions: none"]), { timeout: 10_000 })
  expect(steps).toContain(CODEX_NO_GUIDANCE_NOTE)
  expect(engine.guidanceSent(paneId)).toBeNull()
}, 30_000)

test("Allow runs the command, Deny declines it and says so, both on Got6's card", async () => {
  const paneId = await startAgent("fixer")
  await engine.prompt(paneId, "ask npm test")
  await vi.waitFor(() => expect(requests.pending()).toHaveLength(1), { timeout: 10_000 })
  expect(requests.pending()[0]).toMatchObject({ paneId, toolName: "Command" })
  expect(requests.pending()[0].description).toContain("npm test")
  expect(requests.pending()[0].description).toContain("Why: needs network")
  await vi.waitFor(async () => expect((await engine.snapshot())?.agents[0].status).toBe("blocked"))
  requests.answer(requests.pending()[0].id, "allow")
  await vi.waitFor(() => expect(replies(paneId)).toEqual(["ran npm test"]), { timeout: 10_000 })

  await engine.prompt(paneId, "edit src/a.ts")
  await vi.waitFor(() => expect(requests.pending()).toHaveLength(1), { timeout: 10_000 })
  expect(requests.pending()[0]).toMatchObject({ toolName: "File change", description: "update src/a.ts" })
  requests.answer(requests.pending()[0].id, "deny")
  await vi.waitFor(() => expect(replies(paneId).at(-1)).toBe("left src/a.ts"), { timeout: 10_000 })
  expect(pushed).toContainEqual(expect.objectContaining({ kind: "note", paneId, text: "You denied one of this agent's tool calls (File change)." }))
  // No prompt tool: no config file was written for the run.
  expect(await readdir(path.join(dir, "engine-runs")).catch(() => [])).toEqual([])
}, 30_000)

test("a sub-agent shows while it works; a crash leaves a note and the next message resumes the same thread", async () => {
  const paneId = await startAgent("lead")
  await engine.prompt(paneId, "helper")
  await vi.waitFor(() => expect(replies(paneId)).toEqual(["helper done"]), { timeout: 10_000 })
  expect(pushed).toContainEqual(expect.objectContaining({ kind: "helper", paneId, name: "Check the tests", running: true }))
  expect(subagents.running(paneId, null, Date.now())).toEqual([])
  const thread = sessions.list()[0].sessionId

  await engine.prompt(paneId, "crash")
  await vi.waitFor(() => expect(pushed).toContainEqual(expect.objectContaining({ kind: "note", paneId, text: expect.stringMatching(/exit code 3/) })), { timeout: 10_000 })
  await engine.prompt(paneId, "back")
  await vi.waitFor(() => expect(replies(paneId)).toContain("echo: back"), { timeout: 10_000 })
  expect(sessions.list()[0].sessionId).toBe(thread)
}, 30_000)

test("a sub-agent reported as subAgentActivity counts once while it runs and stops counting when it ends", async () => {
  const paneId = await startAgent("lead")
  const running = () => subagents.details(paneId, null, Date.now()).length
  await engine.prompt(paneId, "subact")
  await vi.waitFor(() => expect(replies(paneId)).toEqual(["sub-agent done"]), { timeout: 10_000 })
  expect(pushed.filter((p) => p.kind === "helper" && p.running === true)).toHaveLength(1)
  expect(pushed).toContainEqual(expect.objectContaining({ kind: "helper", paneId, name: "checker", running: true }))
  expect(running()).toBe(0)
  await engine.prompt(paneId, "subact fail")
  await vi.waitFor(() => expect(replies(paneId)).toEqual(["sub-agent done", "sub-agent done"]), { timeout: 10_000 })
  expect(running()).toBe(0)
  await engine.prompt(paneId, "subact hold")
  await vi.waitFor(() => expect(replies(paneId)).toHaveLength(3), { timeout: 10_000 })
  expect(running()).toBe(1)
  await vi.waitFor(() => expect(running()).toBe(0), { timeout: 10_000 })
  // A sub-agent still counted when the process dies stops counting.
  await engine.prompt(paneId, "subact hold")
  await vi.waitFor(() => expect(replies(paneId)).toHaveLength(4), { timeout: 10_000 })
  expect(running()).toBe(1)
  await engine.prompt(paneId, "crash")
  await vi.waitFor(() => expect(running()).toBe(0), { timeout: 10_000 })
}, 30_000)

test("stopping an agent while a request waits denies it", async () => {
  const paneId = await startAgent("fixer")
  await engine.prompt(paneId, "ask ls")
  await vi.waitFor(() => expect(requests.pending()).toHaveLength(1), { timeout: 10_000 })
  await engine.stopRun(paneId)
  expect(requests.pending()).toEqual([])
}, 30_000)

test("a failed sign-in says to sign in and starts no thread", async () => {
  runEnv.FAKE_CODEX_NOAUTH = "1"
  const paneId = await startAgent("fixer")
  await engine.prompt(paneId, "hello")
  await vi.waitFor(() => expect(pushed).toContainEqual(expect.objectContaining({ kind: "note", paneId, text: CODEX_SIGN_IN_NOTE })), { timeout: 10_000 })
  expect(replies(paneId)).toEqual([])
}, 30_000)

test("an unauthorized turn says to sign in", async () => {
  const paneId = await startAgent("fixer")
  await engine.prompt(paneId, "unauth")
  await vi.waitFor(() => expect(pushed).toContainEqual(expect.objectContaining({ kind: "note", paneId, text: CODEX_SIGN_IN_NOTE })), { timeout: 10_000 })
}, 30_000)

test("a thread that may write stops the run before the message goes", async () => {
  runEnv.FAKE_CODEX_WIDE = "1"
  const paneId = await startAgent("fixer")
  expect(await engine.prompt(paneId, "hello")).toMatchObject({ ok: true })
  await vi.waitFor(() => expect(pushed).toContainEqual(expect.objectContaining({ kind: "note", paneId, text: expect.stringMatching(/^Codex did not take the space's permission mode \(sandbox workspaceWrite/) })), { timeout: 10_000 })
  expect(replies(paneId)).toEqual([])
}, 30_000)

test("a thread that is gone starts a fresh one and the chat says so once; the message goes to the new thread", async () => {
  const paneId = await startAgent("lead")
  await engine.prompt(paneId, "first")
  await vi.waitFor(() => expect(replies(paneId)).toEqual(["echo: first"]), { timeout: 10_000 })
  const before = sessions.list()[0].sessionId
  await engine.prompt(paneId, "crash")
  await vi.waitFor(() => expect(pushed).toContainEqual(expect.objectContaining({ kind: "note", text: expect.stringMatching(/exit code 3/) })), { timeout: 10_000 })
  runEnv.FAKE_CODEX_GONE = "1"
  await engine.prompt(paneId, "again")
  await vi.waitFor(() => expect(replies(paneId)).toContain("echo: again"), { timeout: 10_000 })
  expect(pushed.filter((event) => event.kind === "note" && event.text === "Codex lost its earlier context.")).toHaveLength(1)
  expect(replies(paneId).filter((text) => text === "echo: again")).toHaveLength(1)
  expect(sessions.list()[0].sessionId).not.toBe(before)
}, 30_000)

test("a thread that runs looser than the space's mode is stopped before the message goes", async () => {
  runEnv.FAKE_CODEX_LOOSE = "1"
  const paneId = await startAgent("fixer")
  expect(await engine.prompt(paneId, "hello")).toMatchObject({ ok: true })
  await vi.waitFor(() => expect(pushed).toContainEqual(expect.objectContaining({ kind: "note", paneId, text: expect.stringMatching(/^Codex did not take the space's permission mode \(sandbox dangerFullAccess/) })), { timeout: 10_000 })
  expect(replies(paneId)).toEqual([])
  // Stopped on purpose: no "process stopped" note follows.
  await Promise.all(exits)
  expect(pushed.filter((event) => event.kind === "note" && /exit code|stopped \(/.test(event.text))).toEqual([])
}, 30_000)

test("every request asks for the owner as the approvals reviewer, in any mode, for agents and the lead", async () => {
  for (const [name, m] of [["fixer", "auto"], ["lead", "ask"], ["fixer", "edits"]] as const) {
    mode = m
    const file = path.join(dir, `reviewers-${name}-${m}.log`)
    runEnv.FAKE_CODEX_REVIEWERS = file
    const paneId = await startAgent(name)
    await engine.prompt(paneId, "hello")
    await vi.waitFor(() => expect(replies(paneId)).toEqual(["echo: hello"]), { timeout: 10_000 })
    const lines = (await readFile(file, "utf8")).trim().split("\n")
    expect(lines).toContain("thread/start user")
    expect(lines).toContain("turn/start user")
    expect(lines.filter((line) => line.endsWith(" none"))).toEqual([])
  }
}, 60_000)

test("a thread that reports another reviewer is stopped before the message goes", async () => {
  runEnv.FAKE_CODEX_REVIEWER = "auto_review"
  const paneId = await startAgent("fixer")
  expect(await engine.prompt(paneId, "hello")).toMatchObject({ ok: true })
  await vi.waitFor(() => expect(pushed).toContainEqual(expect.objectContaining({ kind: "note", paneId, text: expect.stringMatching(/^Codex did not take Got6's approval setting \(approvals reviewer auto_review/) })), { timeout: 10_000 })
  expect(replies(paneId)).toEqual([])
}, 30_000)

// Got6's own MCP tools for a Codex agent. The token is only in the environment; the fake reports what it was given.
const configOf = async (paneId: string): Promise<string[]> => {
  await engine.prompt(paneId, "config")
  await vi.waitFor(() => expect(replies(paneId)).toHaveLength(1), { timeout: 10_000 })
  return (replies(paneId)[0] ?? "").replace(/^config: /, "").split(" | ")
}

test("a Codex agent gets Got6's tools: the token only in its environment, never in an argument, and not in its commands", async () => {
  const paneId = await startAgent("fixer")
  const config = await configOf(paneId)
  expect(config).toContain('mcp_servers.got6.url="http://127.0.0.1:9/unused"')
  expect(config).toContain('mcp_servers.got6.bearer_token_env_var="GOT6_MCP_TOKEN"')
  expect(config).toContain('shell_environment_policy.set.GOT6_MCP_TOKEN=""')
  expect(config).toContain('thread shell_environment_policy.exclude=["OWN_*","GOT6_*"]')
  const [token] = host.tokens()
  expect(token).toBeTruthy()
  expect(config.join(" ")).not.toContain(token ?? "?")
  await engine.prompt(paneId, "env")
  await vi.waitFor(() => expect(replies(paneId)).toHaveLength(2), { timeout: 10_000 })
  expect(replies(paneId)[1]).toBe(`token: ${token}`)
}, 30_000)

test("only the tools Claude agents also have without an ask are pre-approved; the model sees no others", async () => {
  const paneId = await startAgent("fixer")
  const config = await configOf(paneId)
  expect(config).toContain(`mcp_servers.got6.enabled_tools=${JSON.stringify([...AGENT_TOOL_NAMES, "save_notebook"])}`)
  expect(config).toContain('mcp_servers.got6.default_tools_approval_mode="prompt"')
  const approved = config.filter((entry) => entry.endsWith('.approval_mode="approve"')).map((entry) => entry.replace(/^mcp_servers\.got6\.tools\./, "").replace(/\.approval_mode.*$/, ""))
  expect(approved).toEqual([...PRE_ALLOWED_AGENT_TOOLS, "save_notebook"])
  expect(approved).not.toContain("report_gate")
  expect(AGENT_TOOL_NAMES).toContain("report_gate")
  // The prompt tool and the lead's tools are never shown or approved.
  expect(config.join(" ")).not.toMatch(/approve"?\]|"decide"|"start_agent"|"status"/)
}, 30_000)

test("a call that must be asked about shows the usual card; Allow and Deny each answer once, for that call only", async () => {
  const paneId = await startAgent("fixer")
  await engine.prompt(paneId, "mcp got6 report_gate")
  await vi.waitFor(() => expect(requests.pending()).toHaveLength(1), { timeout: 10_000 })
  expect(requests.pending()[0]).toMatchObject({ paneId, toolName: "got6: report_gate" })
  expect(requests.pending()[0].description).toContain("MCP server: got6\nTool: report_gate")
  expect(requests.pending()[0].description).toContain('"a": 1')
  await vi.waitFor(async () => expect((await engine.snapshot())?.agents[0].status).toBe("blocked"))
  const id = requests.pending()[0].id
  expect(requests.answer(id, "allow")).toBe(true)
  expect(requests.answer(id, "deny")).toBe(false)
  await vi.waitFor(() => expect(replies(paneId)).toEqual(['answer: {"action":"accept","content":null,"_meta":null}']), { timeout: 10_000 })

  await engine.prompt(paneId, "mcp got6 report_gate")
  await vi.waitFor(() => expect(requests.pending()).toHaveLength(1), { timeout: 10_000 })
  const second = requests.pending()[0].id
  expect(requests.answer(second, "deny")).toBe(true)
  expect(requests.answer(second, "allow")).toBe(false)
  await vi.waitFor(() => expect(replies(paneId)).toHaveLength(2), { timeout: 10_000 })
  expect(replies(paneId)[1]).toBe('answer: {"action":"decline","content":null,"_meta":null}')
  expect(pushed).toContainEqual(expect.objectContaining({ kind: "note", paneId, text: "You denied one of this agent's tool calls (got6: report_gate)." }))
}, 30_000)

test("an owner's own MCP server asks on the same card, with the server's and the tool's name", async () => {
  const paneId = await startAgent("fixer")
  await engine.prompt(paneId, "mcp github create_issue")
  await vi.waitFor(() => expect(requests.pending()).toHaveLength(1), { timeout: 10_000 })
  expect(requests.pending()[0]).toMatchObject({ toolName: "github: create_issue" })
  expect(requests.pending()[0].description).toContain("MCP server: github")
  requests.answer(requests.pending()[0].id, "allow")
  await vi.waitFor(() => expect(replies(paneId)).toEqual(['answer: {"action":"accept","content":null,"_meta":null}']), { timeout: 10_000 })
}, 30_000)

test("an elicitation that is not a tool approval, or has a field Got6 does not know, is declined with a note and never asked", async () => {
  const paneId = await startAgent("fixer")
  for (const [at, what] of ["kind", "field", "mode"].entries()) {
    await engine.prompt(paneId, `mcpbad ${what}`)
    await vi.waitFor(() => expect(replies(paneId)).toHaveLength(at + 1), { timeout: 10_000 })
    expect(replies(paneId)[at]).toBe('answer: {"action":"decline","content":null,"_meta":null}')
    expect(requests.pending()).toEqual([])
  }
  expect(steps.filter((text) => text === UNKNOWN_REQUEST_NOTE)).toHaveLength(3)
}, 30_000)

test("a message sent while a turn runs is taken in only when its own turn starts", async () => {
  const paneId = await startAgent("fixer")
  const taken = (): string[] => pushed.flatMap((event) => (event.kind === "taken" ? event.ids : []))
  const first = await engine.prompt(paneId, "one")
  const second = await engine.prompt(paneId, "two")
  if (!first.ok || !second.ok) throw new Error("not sent")
  expect(first.pickup).toMatch(/^[0-9a-f-]{36}$/)
  expect(taken()).toEqual([])
  await vi.waitFor(() => expect(replies(paneId)).toHaveLength(2), { timeout: 10_000 })
  expect(taken()).toEqual([first.pickup, second.pickup])
  const firstText = pushed.findIndex((event) => event.kind === "taken" && first.pickup !== undefined && event.ids.includes(first.pickup))
  const firstReply = pushed.findIndex((event) => event.kind === "reply")
  expect(firstText).toBeLessThan(firstReply)
}, 30_000)

test("a text before a command is pushed as an update, never a reply, and cleared before the reply", async () => {
  const paneId = await startAgent("fixer")
  await engine.prompt(paneId, "update the beds")
  await vi.waitFor(() => expect(pushed).toContainEqual({ kind: "update", paneId, text: "Checking the beds." }), { timeout: 10_000 })
  expect(replies(paneId)).toEqual([])
  await vi.waitFor(() => expect(replies(paneId)).toEqual(["the beds"]), { timeout: 10_000 })
  expect(pushed.filter((event) => event.kind === "update")).toEqual([{ kind: "update", paneId, text: "Checking the beds." }, { kind: "update", paneId, text: null }])
  expect(pushed.findIndex((event) => event.kind === "update" && event.text === null)).toBeLessThan(pushed.findIndex((event) => event.kind === "reply"))
}, 30_000)
