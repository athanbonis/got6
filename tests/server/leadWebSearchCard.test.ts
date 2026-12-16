import { mkdtemp, readFile, readdir, realpath, rm } from "node:fs/promises"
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
import { createCommandSlot } from "../../src/server/lead/leadRunCommand.js"
import { leadWebSearchTool } from "../../src/server/lead/leadWebSearch.js"
import { createSearchRunner, type SearchRunner } from "../../src/server/lead/searchRunner.js"
import { createPermissionHost } from "../../src/server/permissions/permissionHost.js"
import { PERMISSION_MCP_ROUTE } from "../../src/server/permissions/permissionMcp.js"
import { registerPermissionRoutes } from "../../src/server/permissions/permissionRoutes.js"
import { createPermissionRequests, type PermissionRequests } from "../../src/server/permissions/permissions.js"
import type { PermissionMode } from "../../src/shared/permissionMode.js"

// web_search end to end: the whole process engine, a fake `codex app-server` (a node script, never the real CLI) that really
// calls the tool over HTTP, Got6's MCP route, the card, and the search run: a second fake Codex.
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
let searchEnv: Record<string, string> = {}
let runner: SearchRunner

beforeEach(async () => {
  dir = await realpath(await mkdtemp(path.join(os.tmpdir(), "got6-web-search-")))
  const events = createMemoryEngineEvents()
  pushed = []
  events.subscribe((event) => void pushed.push(event))
  requests = createPermissionRequests()
  const host = createPermissionHost({ requests, dir, url: () => url })
  exits = []
  mode = "ask"
  who = "s1"
  for (const key of Object.keys(runEnv)) delete runEnv[key]
  searchEnv = {}
  const slot = createCommandSlot()
  runner = createSearchRunner({ headlessFor: () => FAKE_HEADLESS, env: () => ({ PATH: path.dirname(process.execPath), FAKE_CODEX_SEARCH_LOG: path.join(dir, "search.txt"), ...searchEnv }), tmp: () => dir })
  app = Fastify()
  registerPermissionRoutes(app, { endpoint: host, requests }, (paneId) => [
    leadWebSearchTool({
      active: () => "ok",
      identity: () => who,
      ask: (card, options) => requests.ask(paneId, card, options),
      search: (run) => runner.run("codex", { ...run, args: [], accountFolder: null }),
      slot,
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
  engine = createProcessEngine({ leadOf: () => true, jobLimitsOf: () => ({ mode: "ask", readOnly: true }), activity: { record: () => undefined, ended: () => undefined, endTurn: () => "turn" }, sessions: createMemoryEngineSessions(), spaces: createMemoryEngineSpaces(), events, spawn, headlessFor: (kind) => (kind === "codex" ? FAKE_HEADLESS : null), permissions: host, permissionModeOf: () => mode, leadModeOf: () => mode, env: runEnv })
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
const searched = async (): Promise<boolean> => (await readFile(path.join(dir, "search.txt"), "utf8").catch(() => null)) !== null
const folders = async (): Promise<string[]> => (await readdir(dir)).filter((name) => name.startsWith("got6-search-"))
const ASK = `call web_search ${JSON.stringify({ query: "tides in Piraeus" })}`

async function cardOf(paneId: string): Promise<string> {
  await engine.prompt(paneId, ASK)
  await vi.waitFor(() => expect(requests.pending()).toHaveLength(1), { timeout: 10_000 })
  return requests.pending()[0]?.id ?? ""
}

test("Allow: the card shows the query, nothing is searched before the answer, and the lead gets what was found", async () => {
  const paneId = await startLead()
  const id = await cardOf(paneId)
  expect(requests.pending()[0]).toMatchObject({ paneId, toolName: "WebSearch", description: expect.stringContaining('"query": "tides in Piraeus"') })
  await new Promise((resolve) => setTimeout(resolve, 200))
  expect(await searched()).toBe(false)
  expect(requests.answer(id, "allow")).toBe(true)
  await vi.waitFor(() => expect(replies(paneId)).toHaveLength(1), { timeout: 15_000 })
  expect(replies(paneId)[0]).toContain("found: tides in Piraeus")
  expect(replies(paneId)[0]).toContain("https://example.com/a")
  expect(await folders()).toEqual([])
}, 30_000)

test("Deny: nothing is searched and Codex is told", async () => {
  const paneId = await startLead()
  requests.answer(await cardOf(paneId), "deny")
  await vi.waitFor(() => expect(replies(paneId)).toHaveLength(1), { timeout: 10_000 })
  expect(replies(paneId)[0]).toMatch(/^error: .*did not allow/)
  expect(await searched()).toBe(false)
}, 30_000)

test("stopping the lead takes the card away and a late Allow searches nothing", async () => {
  const paneId = await startLead()
  const id = await cardOf(paneId)
  await engine.stopRun(paneId)
  await vi.waitFor(() => expect(requests.pending()).toEqual([]), { timeout: 10_000 })
  expect(requests.answer(id, "allow")).toBe(false)
  await new Promise((resolve) => setTimeout(resolve, 300))
  expect(await searched()).toBe(false)
}, 30_000)

test("stopping the lead while it searches ends the search and removes its folder", async () => {
  searchEnv = { FAKE_CODEX_SEARCH: "hang" }
  const paneId = await startLead()
  requests.answer(await cardOf(paneId), "allow")
  await vi.waitFor(async () => expect(await searched()).toBe(true), { timeout: 10_000 })
  await engine.stopRun(paneId)
  await vi.waitFor(async () => expect(await folders()).toEqual([]), { timeout: 10_000 })
}, 30_000)
