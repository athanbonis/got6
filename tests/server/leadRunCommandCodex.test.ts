import { readFile, realpath, rm } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"
import Fastify, { type FastifyInstance } from "fastify"
import { afterEach, beforeEach, expect, test, vi } from "vitest"
import { CODEX_HEADLESS } from "../../src/server/engine/codex/codexAppServer.js"
import { createMemoryEngineEvents, type EngineEvent } from "../../src/server/engine/engineEvents.js"
import { createMemoryEngineSessions, createMemoryEngineSpaces } from "../../src/server/engine/engineSessions.js"
import type { HeadlessAgent } from "../../src/server/engine/headless.js"
import { spawnOwnedProcess, type OwnedProcess } from "../../src/server/engine/ownedProcess.js"
import { createProcessEngine, type ProcessEngine } from "../../src/server/engine/processEngine.js"
import { createCommandRunner } from "../../src/server/lead/commandRunner.js"
import { createCommandSlot, leadRunCommandTool } from "../../src/server/lead/leadRunCommand.js"
import { createPermissionHost } from "../../src/server/permissions/permissionHost.js"
import { PERMISSION_MCP_ROUTE } from "../../src/server/permissions/permissionMcp.js"
import { registerPermissionRoutes } from "../../src/server/permissions/permissionRoutes.js"
import { createPermissionRequests, type PermissionRequests } from "../../src/server/permissions/permissions.js"
import type { PermissionMode } from "../../src/shared/permissionMode.js"
import { tempDir } from "./tempDir.js"

// run_command end to end: the whole process engine, a fake `codex app-server` (a node script, never the real CLI) that really
// calls the tool over HTTP, Got6's MCP route, the card, and a real small child process.
const FAKE_CODEX = fileURLToPath(new URL("../fixtures/fake-codex.mjs", import.meta.url))
const FAKE_HEADLESS: HeadlessAgent = { ...CODEX_HEADLESS, launch: () => ({ file: process.execPath, prefix: [FAKE_CODEX] }) }

let dir: string
let engine: ProcessEngine
let requests: PermissionRequests
let app: FastifyInstance
let pushed: EngineEvent[]
let exits: Promise<void>[]
let mode: PermissionMode
let who: string
let url: string
const runEnv: Record<string, string> = {}
const runner = createCommandRunner()

beforeEach(async () => {
  dir = await realpath(await tempDir("got6-run-command-"))
  const events = createMemoryEngineEvents()
  pushed = []
  events.subscribe((event) => void pushed.push(event))
  requests = createPermissionRequests()
  const host = createPermissionHost({ requests, dir, url: () => url })
  exits = []
  mode = "auto"
  who = "s1"
  for (const key of Object.keys(runEnv)) delete runEnv[key]
  const slot = createCommandSlot()
  app = Fastify()
  registerPermissionRoutes(app, { endpoint: host, requests }, (paneId) => [
    leadRunCommandTool({
      roots: () => [dir],
      active: () => "ok",
      identity: () => who,
      ask: (card, options) => requests.ask(paneId, card, options),
      runner,
      slot,
      program: () => ({ env: { PATH: path.dirname(process.execPath) }, platform: process.platform, execPath: process.execPath }),
      env: () => ({ PATH: path.dirname(process.execPath) }),
      secrets: () => [],
      limits: { watchMs: 30 },
    }),
  ])
  await app.listen({ host: "127.0.0.1", port: 0 })
  const address = app.server.address()
  url = `http://127.0.0.1:${typeof address === "object" && address !== null ? address.port : 0}${PERMISSION_MCP_ROUTE}`
  const spawn = (command: string, args: readonly string[], cwd: string, env?: Readonly<Record<string, string>>): OwnedProcess => {
    const proc = spawnOwnedProcess(command, args, cwd, env)
    exits.push(new Promise((resolve) => proc.onExit(() => resolve())))
    return proc
  }
  engine = createProcessEngine({ leadOf: () => true, jobLimitsOf: () => ({ mode: "ask", readOnly: true }), activity: { record: () => undefined, ended: () => undefined, endTurn: () => "turn" }, sessions: createMemoryEngineSessions(), spaces: createMemoryEngineSpaces(), events, spawn, headlessFor: (kind) => (kind === "codex" ? FAKE_HEADLESS : null), permissions: host, permissionModeOf: () => mode, env: runEnv })
})

afterEach(async () => {
  const snapshot = await engine.snapshot()
  for (const space of snapshot?.spaces ?? []) await engine.closeWorkspace(space.id)
  await Promise.all(exits)
  requests.cancelAll()
  runner.killAll()
  await app.close()
  await rm(dir, { recursive: true, force: true })
})

async function startLead(): Promise<string> {
  const space = await engine.createWorkspace("Garden", dir)
  if (!space.ok) throw new Error("no space")
  const tab = await engine.createTab(space.workspaceId, dir, "lead")
  if (!tab.ok) throw new Error("no tab")
  expect(await engine.startAgent("lead", "codex", tab.paneId, [])).toEqual({ ok: true })
  return tab.paneId
}

const replies = (paneId: string): string[] => pushed.flatMap((event) => (event.kind === "reply" && event.paneId === paneId ? [event.text] : []))
const marker = (): string => path.join(dir, "ran.txt")
const didRun = async (): Promise<boolean> => (await readFile(marker(), "utf8").catch(() => null)) !== null
const input = (more: Record<string, unknown> = {}): string => JSON.stringify({ program: "node", args: ["-e", `require("fs").writeFileSync(process.argv[1], "x"); console.log("ok-output")`, marker()], folder: dir, ...more })

test("Allow in Auto mode: the card still appears, and the command runs only after Allow", async () => {
  const paneId = await startLead()
  await engine.prompt(paneId, `call run_command ${input()}`)
  await vi.waitFor(() => expect(requests.pending()).toHaveLength(1), { timeout: 10_000 })
  const [card] = requests.pending()
  expect(card?.paneId).toBe(paneId)
  expect(card?.description).toContain(`Starts in the folder: ${JSON.stringify(dir)}`)
  expect(card?.description).toContain(`"-e"`)
  expect(await didRun()).toBe(false)
  expect(requests.answer(card?.id ?? "", "allow")).toBe(true)
  await vi.waitFor(() => expect(replies(paneId)).toHaveLength(1), { timeout: 10_000 })
  expect(replies(paneId)[0]).toMatch(/^result: Ran in .*\nExit code: 0\./)
  expect(replies(paneId)[0]).toContain("ok-output")
  expect(await didRun()).toBe(true)
}, 30_000)

test("a first turn whose session id becomes known while the card waits: the card stays, and Allow runs it", async () => {
  who = ""
  const paneId = await startLead()
  await engine.prompt(paneId, `call run_command ${input()}`)
  await vi.waitFor(() => expect(requests.pending()).toHaveLength(1), { timeout: 10_000 })
  who = "s1"
  await new Promise((resolve) => setTimeout(resolve, 200))
  expect(requests.answer(requests.pending()[0]?.id ?? "", "allow")).toBe(true)
  await vi.waitFor(() => expect(replies(paneId)).toHaveLength(1), { timeout: 10_000 })
  expect(replies(paneId)[0]).toMatch(/^result: Ran in .*\nExit code: 0\./)
  expect(await didRun()).toBe(true)
}, 30_000)

test("a run that ended while the card waits: the card goes, a new session's id changes nothing, and nothing runs", async () => {
  who = ""
  const paneId = await startLead()
  await engine.prompt(paneId, `call run_command ${input()}`)
  await vi.waitFor(() => expect(requests.pending()).toHaveLength(1), { timeout: 10_000 })
  const id = requests.pending()[0]?.id ?? ""
  await engine.stopRun(paneId)
  who = "s2"
  await vi.waitFor(() => expect(requests.pending()).toEqual([]), { timeout: 10_000 })
  expect(requests.answer(id, "allow")).toBe(false)
  await new Promise((resolve) => setTimeout(resolve, 300))
  expect(await didRun()).toBe(false)
}, 30_000)

test("Deny: nothing runs and Codex is told", async () => {
  const paneId = await startLead()
  await engine.prompt(paneId, `call run_command ${input()}`)
  await vi.waitFor(() => expect(requests.pending()).toHaveLength(1), { timeout: 10_000 })
  requests.answer(requests.pending()[0]?.id ?? "", "deny")
  await vi.waitFor(() => expect(replies(paneId)).toHaveLength(1), { timeout: 10_000 })
  expect(replies(paneId)[0]).toMatch(/^error: .*did not allow/)
  expect(await didRun()).toBe(false)
}, 30_000)

test("Codex gives up (drops the connection): the card goes away and a late Allow runs nothing", async () => {
  runEnv.FAKE_CODEX_TOOL_MS = "600"
  const paneId = await startLead()
  await engine.prompt(paneId, `call run_command ${input()}`)
  await vi.waitFor(() => expect(requests.pending()).toHaveLength(1), { timeout: 10_000 })
  const id = requests.pending()[0]?.id ?? ""
  await vi.waitFor(() => expect(requests.pending()).toEqual([]), { timeout: 10_000 })
  expect(requests.answer(id, "allow")).toBe(false)
  await vi.waitFor(() => expect(replies(paneId)).toHaveLength(1), { timeout: 10_000 })
  expect(replies(paneId)[0]).toMatch(/^error: gave up/)
  await new Promise((resolve) => setTimeout(resolve, 300))
  expect(await didRun()).toBe(false)
}, 30_000)

test("Codex gives up with a cancel message: the same", async () => {
  runEnv.FAKE_CODEX_TOOL_MS = "600"
  runEnv.FAKE_CODEX_CANCEL = "1"
  const paneId = await startLead()
  await engine.prompt(paneId, `call run_command ${input()}`)
  await vi.waitFor(() => expect(requests.pending()).toHaveLength(1), { timeout: 10_000 })
  await vi.waitFor(() => expect(requests.pending()).toEqual([]), { timeout: 10_000 })
  await vi.waitFor(() => expect(replies(paneId)).toHaveLength(1), { timeout: 10_000 })
  expect(await didRun()).toBe(false)
}, 30_000)

test("stopping the lead takes the card away and nothing runs", async () => {
  const paneId = await startLead()
  await engine.prompt(paneId, `call run_command ${input()}`)
  await vi.waitFor(() => expect(requests.pending()).toHaveLength(1), { timeout: 10_000 })
  const id = requests.pending()[0]?.id ?? ""
  await engine.stopRun(paneId)
  await vi.waitFor(() => expect(requests.pending()).toEqual([]), { timeout: 10_000 })
  expect(requests.answer(id, "allow")).toBe(false)
  await new Promise((resolve) => setTimeout(resolve, 300))
  expect(await didRun()).toBe(false)
}, 30_000)

test("a folder that is not approved is refused with no card", async () => {
  const paneId = await startLead()
  await engine.prompt(paneId, `call run_command ${input({ folder: os.tmpdir() })}`)
  await vi.waitFor(() => expect(replies(paneId)).toHaveLength(1), { timeout: 10_000 })
  expect(replies(paneId)[0]).toMatch(/^error: Not allowed/)
  expect(requests.pending()).toEqual([])
  expect(await didRun()).toBe(false)
}, 30_000)
