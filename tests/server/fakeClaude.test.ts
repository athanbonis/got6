import { mkdtemp, readdir, rm } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"
import type { FastifyInstance } from "fastify"
import { afterEach, beforeEach, expect, test, vi } from "vitest"
import { buildApp } from "../../src/server/http/app.js"
import { CLAUDE_HEADLESS } from "../../src/server/engine/claude/claudeHeadless.js"
import { createMemoryEngineEvents, type EngineEvent } from "../../src/server/engine/engineEvents.js"
import { trackEngineHelpers } from "../../src/server/engine/engineReplies.js"
import { createMemoryEngineSessions, createMemoryEngineSpaces } from "../../src/server/engine/engineSessions.js"
import type { HeadlessAgent } from "../../src/server/engine/headless.js"
import { spawnOwnedProcess, type OwnedProcess } from "../../src/server/engine/ownedProcess.js"
import { createPermissionHost } from "../../src/server/permissions/permissionHost.js"
import { PERMISSION_MCP_ROUTE } from "../../src/server/permissions/permissionMcp.js"
import { createPermissionRequests, type PermissionRequests } from "../../src/server/permissions/permissions.js"
import { createPoller } from "../../src/server/engine/poller.js"
import { createProcessEngine } from "../../src/server/engine/processEngine.js"
import { openProfile } from "../../src/server/settings/profile.js"
import { openSpaceHomes } from "../../src/server/spaces/spaceHomes.js"
import { openStore } from "../../src/server/messages/store.js"
import { createSubagentTracker } from "../../src/server/engine/subagents.js"
import { RATE_WARNING_NOTE } from "../../src/server/engine/headless.js"
import type { Engine } from "../../src/server/engine/engine.js"
import { sessionHeaders } from "./session.js"

// The whole process engine against a fake `claude` (a node script, never the real binary), with Got6 listening on a free 127.0.0.1 port.
const FAKE_CLAUDE = fileURLToPath(new URL("../fixtures/fake-claude.mjs", import.meta.url))
const KEY = "session-key-e2e"
const FAKE_HEADLESS: HeadlessAgent = { ...CLAUDE_HEADLESS, command: process.execPath, args: (resumeId, extra) => [FAKE_CLAUDE, ...CLAUDE_HEADLESS.args(resumeId, extra)] }

let dir: string
let app: FastifyInstance
let engine: Engine
let requests: PermissionRequests
let pushed: EngineEvent[]
let exits: Promise<void>[]
let subagents: ReturnType<typeof createSubagentTracker>

beforeEach(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), "got6-fake-claude-"))
  const store = await openStore(dir)
  const events = createMemoryEngineEvents()
  pushed = []
  events.subscribe((event) => {
    pushed.push(event)
  })
  subagents = createSubagentTracker()
  trackEngineHelpers(events, subagents)
  let url: string | null = null
  requests = createPermissionRequests()
  const host = createPermissionHost({ requests, dir, url: () => url })
  exits = []
  const spawn = (command: string, args: readonly string[], cwd: string, env?: Readonly<Record<string, string>>): OwnedProcess => {
    const proc = spawnOwnedProcess(command, args, cwd, env)
    exits.push(new Promise((resolve) => proc.onExit(() => resolve())))
    return proc
  }
  engine = createProcessEngine({ sessions: createMemoryEngineSessions(), spaces: createMemoryEngineSpaces(), events, spawn, headlessFor: (kind) => (kind === "claude" ? FAKE_HEADLESS : null), permissions: host })
  const poller = createPoller(engine, store)
  app = buildApp({ engine, store, poller, spaceHomes: await openSpaceHomes(dir), profile: await openProfile(dir), sessionKey: KEY, hookToken: "hook-token-e2e", webRoot: null, subagents, permissions: { endpoint: host, requests } })
  await app.listen({ host: "127.0.0.1", port: 0 })
  const address = app.server.address()
  if (address === null || typeof address === "string") throw new Error("no port")
  url = `http://127.0.0.1:${address.port}${PERMISSION_MCP_ROUTE}`
})

afterEach(async () => {
  const snapshot = await engine.snapshot()
  // Stops run side by side: each can take seconds.
  await Promise.all((snapshot?.spaces ?? []).map((space) => engine.closeWorkspace(space.id)))
  // Every process this test started has ended.
  await Promise.all(exits)
  requests.cancelAll()
  await app.close()
  await rm(dir, { recursive: true, force: true })
})

async function startAgent(name: string): Promise<string> {
  const space = await engine.createWorkspace("Garden", dir)
  if (!space.ok) throw new Error("no space")
  const tab = await engine.createTab(space.workspaceId, dir, name)
  if (!tab.ok) throw new Error("no tab")
  expect(await engine.startAgent(name, "claude", tab.paneId)).toEqual({ ok: true })
  return tab.paneId
}

const replies = (paneId: string): string[] => pushed.flatMap((event) => (event.kind === "reply" && event.paneId === paneId ? [event.text] : []))

test("Allow from the page lets the call run; Deny tells the agent why; the config file goes with the run", async () => {
  const paneId = await startAgent("fixer")
  expect(await engine.prompt(paneId, "ask npm test")).toEqual({ ok: true })
  await vi.waitFor(() => expect(requests.pending()).toHaveLength(1), { timeout: 10_000 })
  expect(requests.pending()[0]).toMatchObject({ paneId, toolName: "Bash", description: "npm test" })
  await vi.waitFor(async () => expect((await engine.snapshot())?.agents[0].status).toBe("blocked"))
  const answer = (id: string, decision: string) => app.inject({ method: "POST", url: `/api/permissions/${id}`, headers: sessionHeaders(KEY), payload: { decision } })
  expect((await answer(requests.pending()[0].id, "allow")).statusCode).toBe(200)
  await vi.waitFor(() => expect(replies(paneId)).toEqual(["Ran it."]), { timeout: 10_000 })

  await engine.prompt(paneId, "ask rm -rf /")
  await vi.waitFor(() => expect(requests.pending()).toHaveLength(1), { timeout: 10_000 })
  await answer(requests.pending()[0].id, "deny")
  await vi.waitFor(() => expect(replies(paneId).at(-1)).toBe("Not allowed: The user denied this in Got6."), { timeout: 10_000 })
  expect(await readdir(path.join(dir, "engine-runs"))).toHaveLength(1)
}, 30_000)

test("two agents at once: a helper shows while it works, usage and a rate-limit note arrive, and one crash leaves the other working", async () => {
  const first = await startAgent("lead")
  const second = await startAgent("tester")
  await engine.prompt(first, "helper")
  await engine.prompt(second, "hello")
  await vi.waitFor(() => expect(subagents.running(first, null, Date.now())).toEqual(["Check the beds"]), { timeout: 10_000 })
  await vi.waitFor(() => expect(replies(first)).toEqual(["The helper checked the beds."]), { timeout: 10_000 })
  expect(subagents.running(first, null, Date.now())).toEqual([])
  await vi.waitFor(() => expect(replies(second)).toEqual(["echo: hello"]), { timeout: 10_000 })
  expect(pushed).toContainEqual(expect.objectContaining({ kind: "usage", paneId: second, modelId: "claude-fake-1", costUsd: 0.01, context: expect.objectContaining({ size: 10000, inputTokens: 1000 }) }))
  expect(pushed).toContainEqual(expect.objectContaining({ kind: "note", paneId: second, text: RATE_WARNING_NOTE }))

  await engine.prompt(first, "crash")
  await vi.waitFor(() => expect(pushed).toContainEqual(expect.objectContaining({ kind: "note", paneId: first, text: expect.stringMatching(/exit code 3/) })), { timeout: 10_000 })
  await engine.prompt(second, "still there?")
  await vi.waitFor(() => expect(replies(second)).toContain("echo: still there?"), { timeout: 10_000 })
  // The crashed one resumes its own session in a new process.
  await engine.prompt(first, "back")
  await vi.waitFor(() => expect(replies(first)).toContain("echo: back"), { timeout: 10_000 })
}, 30_000)

test("stopping an agent while a request waits denies it and removes its config file", async () => {
  const paneId = await startAgent("fixer")
  await engine.prompt(paneId, "ask ls")
  await vi.waitFor(() => expect(requests.pending()).toHaveLength(1), { timeout: 10_000 })
  const snapshot = await engine.snapshot()
  await engine.closeTab(snapshot?.agents[0].tabId ?? "")
  expect(requests.pending()).toEqual([])
  expect(await readdir(path.join(dir, "engine-runs"))).toEqual([])
}, 30_000)
