import { mkdtemp, readdir, rm } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { afterEach, beforeEach, expect, test, vi } from "vitest"
import { KIMI_HEADLESS } from "../../src/server/engine/kimi/kimiAcp.js"
import { createMemoryEngineEvents, type EngineEvent } from "../../src/server/engine/engineEvents.js"
import { trackEngineHelpers } from "../../src/server/engine/engineReplies.js"
import { createMemoryEngineSessions, createMemoryEngineSpaces, type EngineSessions } from "../../src/server/engine/engineSessions.js"
import type { HeadlessAgent } from "../../src/server/engine/headless.js"
import { spawnOwnedProcess, type OwnedProcess } from "../../src/server/engine/ownedProcess.js"
import { createPermissionHost } from "../../src/server/permissions/permissionHost.js"
import { createPermissionRequests, type PermissionRequests } from "../../src/server/permissions/permissions.js"
import { createProcessEngine, type ProcessEngine } from "../../src/server/engine/processEngine.js"
import { createSubagentTracker } from "../../src/server/engine/subagents.js"
import type { PermissionMode } from "../../src/shared/permissionMode.js"

// The whole process engine against a fake `kimi acp` (a node script, never the real CLI).
const FAKE_KIMI = fileURLToPath(new URL("../fixtures/fake-kimi.mjs", import.meta.url))
const FAKE_HEADLESS: HeadlessAgent = { ...KIMI_HEADLESS, launch: () => ({ file: process.execPath, prefix: [FAKE_KIMI] }) }

let dir: string
let engine: ProcessEngine
let sessions: EngineSessions
let requests: PermissionRequests
let pushed: EngineEvent[]
let exits: Promise<void>[]
let subagents: ReturnType<typeof createSubagentTracker>
let mode: PermissionMode
// Added to each run's environment; a test may set the fake's switches here.
const runEnv: Record<string, string> = {}

beforeEach(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), "got6-fake-kimi-"))
  const events = createMemoryEngineEvents()
  pushed = []
  events.subscribe((event) => {
    pushed.push(event)
  })
  subagents = createSubagentTracker()
  trackEngineHelpers(events, subagents)
  requests = createPermissionRequests()
  // Not listening: the host still asks the owner for a protocol agent; it only has no MCP endpoint to give.
  const host = createPermissionHost({ requests, dir, url: () => "http://127.0.0.1:9/unused" })
  exits = []
  mode = "auto"
  for (const key of Object.keys(runEnv)) delete runEnv[key]
  const spawn = (command: string, args: readonly string[], cwd: string, env?: Readonly<Record<string, string>>): OwnedProcess => {
    const proc = spawnOwnedProcess(command, args, cwd, env)
    exits.push(new Promise((resolve) => proc.onExit(() => resolve())))
    return proc
  }
  sessions = createMemoryEngineSessions()
  engine = createProcessEngine({ sessions, spaces: createMemoryEngineSpaces(), events, spawn, headlessFor: (kind) => (kind === "kimi" ? FAKE_HEADLESS : null), permissions: host, permissionModeOf: () => mode, env: runEnv })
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
  expect(await engine.startAgent(name, "kimi", tab.paneId, args)).toEqual({ ok: true })
  return tab.paneId
}

const replies = (paneId: string): string[] => pushed.flatMap((event) => (event.kind === "reply" && event.paneId === paneId ? [event.text] : []))
const notes = (paneId: string): string[] => pushed.flatMap((event) => (event.kind === "note" && event.paneId === paneId ? [event.text] : []))

test("a message starts a session and comes back as one reply from joined chunks", async () => {
  const paneId = await startAgent("fixer")
  expect(await engine.prompt(paneId, "hello")).toMatchObject({ ok: true })
  await vi.waitFor(() => expect(replies(paneId)).toEqual(["echo: hello"]), { timeout: 10_000 })
  expect(sessions.list()[0].sessionId).toMatch(/^kimi-/)
  expect(pushed.at(-1)).toMatchObject({ kind: "status", status: "idle" })
}, 30_000)

test("Allow runs the command, Deny skips it and says so, both on Got6's card", async () => {
  const paneId = await startAgent("fixer")
  await engine.prompt(paneId, "ask npm test")
  await vi.waitFor(() => expect(requests.pending()).toHaveLength(1), { timeout: 10_000 })
  expect(requests.pending()[0]).toMatchObject({ paneId, toolName: "Command" })
  expect(requests.pending()[0].description).toContain("npm test")
  await vi.waitFor(async () => expect((await engine.snapshot())?.agents[0].status).toBe("blocked"))
  requests.answer(requests.pending()[0].id, "allow")
  await vi.waitFor(() => expect(replies(paneId)).toEqual(["ran npm test"]), { timeout: 10_000 })

  await engine.prompt(paneId, "ask rm -rf x")
  await vi.waitFor(() => expect(requests.pending()).toHaveLength(1), { timeout: 10_000 })
  requests.answer(requests.pending()[0].id, "deny")
  await vi.waitFor(() => expect(replies(paneId).at(-1)).toBe("skipped rm -rf x"), { timeout: 10_000 })
  expect(notes(paneId)).toContain("You denied one of this agent's tool calls (Command).")
  expect(await readdir(path.join(dir, "engine-runs")).catch(() => [])).toEqual([])
}, 30_000)

test("a crash leaves a note and the next message resumes the same session (replay not shown)", async () => {
  const paneId = await startAgent("lead")
  await engine.prompt(paneId, "hello")
  await vi.waitFor(() => expect(replies(paneId)).toEqual(["echo: hello"]), { timeout: 10_000 })
  const id = sessions.list()[0].sessionId
  await engine.prompt(paneId, "crash")
  await vi.waitFor(() => expect(notes(paneId).some((text) => /exit code 3/.test(text))).toBe(true), { timeout: 10_000 })
  await engine.prompt(paneId, "back")
  await vi.waitFor(() => expect(replies(paneId)).toContain("echo: back"), { timeout: 10_000 })
  expect(replies(paneId)).not.toContain("old message")
  expect(sessions.list()[0].sessionId).toBe(id)
}, 30_000)

test("stopping an agent while a request waits denies it", async () => {
  const paneId = await startAgent("fixer")
  await engine.prompt(paneId, "ask ls")
  await vi.waitFor(() => expect(requests.pending()).toHaveLength(1), { timeout: 10_000 })
  await engine.stopRun(paneId)
  expect(requests.pending()).toEqual([])
}, 30_000)

test("a session that stays in a looser mode is stopped before the message goes", async () => {
  runEnv.FAKE_KIMI_LOOSE = "1"
  const paneId = await startAgent("fixer")
  expect(await engine.prompt(paneId, "hello")).toMatchObject({ ok: true })
  await vi.waitFor(() => expect(notes(paneId).some((text) => /^Kimi did not take Got6's safe mode \(/.test(text))).toBe(true), { timeout: 10_000 })
  expect(replies(paneId)).toEqual([])
  await Promise.all(exits)
  expect(notes(paneId).filter((text) => /exit code|stopped \(/.test(text))).toEqual([])
}, 30_000)

test("not signed in: the owner is told to run kimi login and nothing is answered", async () => {
  runEnv.FAKE_KIMI_AUTH = "1"
  const paneId = await startAgent("fixer")
  await engine.prompt(paneId, "hello")
  await vi.waitFor(() => expect(JSON.stringify(pushed)).toContain("kimi login"), { timeout: 10_000 })
  expect(replies(paneId)).toEqual([])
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
