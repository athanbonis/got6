import { mkdtemp, readFile, rm } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { afterEach, beforeEach, expect, test, vi } from "vitest"
import { CODEX_HEADLESS } from "../../src/server/engine/codex/codexAppServer.js"
import { createMemoryEngineEvents, type EngineEvent } from "../../src/server/engine/engineEvents.js"
import { trackEngineHelpers } from "../../src/server/engine/engineReplies.js"
import { createMemoryEngineSessions, createMemoryEngineSpaces, type EngineSessions } from "../../src/server/engine/engineSessions.js"
import type { HeadlessAgent } from "../../src/server/engine/headless.js"
import { spawnOwnedProcess, type OwnedProcess } from "../../src/server/engine/ownedProcess.js"
import { createPermissionHost } from "../../src/server/permissions/permissionHost.js"
import { createPermissionRequests, type PermissionRequests } from "../../src/server/permissions/permissions.js"
import { createProcessEngine, type ProcessEngine } from "../../src/server/engine/processEngine.js"
import { createSubagentTracker } from "../../src/server/engine/subagents.js"

// Got6's own steer, the live context and the compaction items of a Codex turn, against the fake `codex app-server` (a node script, never the real CLI).
const FAKE_CODEX = fileURLToPath(new URL("../fixtures/fake-codex.mjs", import.meta.url))
const FAKE_HEADLESS: HeadlessAgent = { ...CODEX_HEADLESS, launch: () => ({ file: process.execPath, prefix: [FAKE_CODEX] }) }

let dir: string
let engine: ProcessEngine
let sessions: EngineSessions
let requests: PermissionRequests
let pushed: EngineEvent[]
let exits: Promise<void>[]
let log: string
const runEnv: Record<string, string> = {}

beforeEach(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), "got6-codex-compaction-"))
  log = path.join(dir, "fake.log")
  const events = createMemoryEngineEvents()
  pushed = []
  events.subscribe((event) => {
    pushed.push(event)
  })
  const subagents = createSubagentTracker()
  trackEngineHelpers(events, subagents)
  requests = createPermissionRequests()
  const host = createPermissionHost({ requests, dir, url: () => "http://127.0.0.1:9/unused" })
  exits = []
  for (const key of Object.keys(runEnv)) delete runEnv[key]
  runEnv.FAKE_CODEX_LOG = log
  const spawn = (command: string, args: readonly string[], cwd: string, env?: Readonly<Record<string, string>>): OwnedProcess => {
    const proc = spawnOwnedProcess(command, args, cwd, env)
    exits.push(new Promise((resolve) => proc.onExit(() => resolve())))
    return proc
  }
  sessions = createMemoryEngineSessions()
  const activity = { record: () => undefined, ended: () => undefined, endTurn: () => "turn" }
  engine = createProcessEngine({ activity, sessions, spaces: createMemoryEngineSpaces(), events, spawn, headlessFor: (kind) => (kind === "codex" ? FAKE_HEADLESS : null), permissions: host, permissionModeOf: () => "auto", env: runEnv })
})

afterEach(async () => {
  const snapshot = await engine.snapshot()
  for (const space of snapshot?.spaces ?? []) await engine.closeWorkspace(space.id)
  await Promise.all(exits)
  requests.cancelAll()
  await rm(dir, { recursive: true, force: true })
})

async function startAgent(name: string): Promise<string> {
  const space = await engine.createWorkspace("Garden", dir)
  if (!space.ok) throw new Error("no space")
  const tab = await engine.createTab(space.workspaceId, dir, name)
  if (!tab.ok) throw new Error("no tab")
  expect(await engine.startAgent(name, "codex", tab.paneId, [])).toEqual({ ok: true })
  return tab.paneId
}

const wait = { timeout: 10_000 }
const live = (): { tokens: number; windowSize: number; compactAt: number }[] => pushed.flatMap((event) => (event.kind === "contextLive" ? [{ tokens: event.tokens, windowSize: event.windowSize, compactAt: event.compactAt }] : []))
const phases = (): string[] => pushed.flatMap((event) => (event.kind === "compaction" ? [event.phase] : []))
const replies = (): string[] => pushed.flatMap((event) => (event.kind === "reply" ? [event.text] : []))
const taken = (): string[] => pushed.flatMap((event) => (event.kind === "taken" ? event.ids : []))
const log_ = async (): Promise<string[]> => (await readFile(log, "utf8").catch(() => "")).split(/\r?\n/)
const steered = async (): Promise<string[]> => (await log_()).filter((line) => line.startsWith("steer: ")).map((line) => line.slice(7))
const starts = async (): Promise<number> => (await log_()).filter((line) => line === "turn/start").length

async function say(paneId: string, text: string): Promise<string> {
  const sent = await engine.prompt(paneId, text)
  if (!sent.ok || sent.pickup === undefined) throw new Error("not sent")
  return sent.pickup
}

test("the context is reported while the turn runs, with the window and where Codex compacts (90% of the window)", async () => {
  const paneId = await startAgent("fixer")
  await say(paneId, "long 2000,6000")
  await vi.waitFor(() => expect(live().map((reading) => reading.tokens)).toEqual([2000, 6000]), wait)
  expect(live()[1]).toEqual({ tokens: 6000, windowSize: 10000, compactAt: 9000 })
  await engine.steer?.(paneId, "x")
  await say(paneId, "go")
  await vi.waitFor(() => expect(replies()).toHaveLength(1), wait)
}, 30_000)

test("the owner's own limit is where Codex compacts, but never above 90%", async () => {
  runEnv.FAKE_CODEX_COMPACT_LIMIT = "5000"
  const paneId = await startAgent("fixer")
  await say(paneId, "long 1000")
  await vi.waitFor(() => expect(live()).toEqual([{ tokens: 1000, windowSize: 10000, compactAt: 5000 }]), wait)
  await say(paneId, "go")
  await vi.waitFor(() => expect(replies()).toHaveLength(1), wait)
}, 30_000)

test("a compaction item is reported as started and ended", async () => {
  const paneId = await startAgent("fixer")
  await say(paneId, "long 8000,compact,3000")
  await vi.waitFor(() => expect(phases()).toEqual(["started", "ended"]), wait)
  await vi.waitFor(() => expect(live().map((reading) => reading.tokens)).toEqual([8000, 3000]), wait)
  await say(paneId, "go")
  await vi.waitFor(() => expect(replies()).toHaveLength(1), wait)
}, 30_000)

test("Got6's own steer goes into the running turn and is not a message: no turn, no pickup, nothing queued", async () => {
  const paneId = await startAgent("fixer")
  const first = await say(paneId, "long 1000")
  await vi.waitFor(() => expect(taken()).toEqual([first]), wait)
  expect(await engine.steer?.(paneId, "save now")).toBe(true)
  await vi.waitFor(async () => expect(await steered()).toEqual(["save now"]), wait)
  await say(paneId, "go")
  await vi.waitFor(() => expect(replies()).toEqual(["held: save now | go"]), wait)
  expect(await starts()).toBe(1)
  expect(taken()).toHaveLength(2)
}, 30_000)

test("it is not sent when no turn runs, or when a message of the owner waits, so the owner's text is never passed", async () => {
  const paneId = await startAgent("fixer")
  expect(await engine.steer?.(paneId, "too early")).toBe(false)
  const first = await say(paneId, "long 1000")
  await vi.waitFor(() => expect(taken()).toEqual([first]), wait)
  // Two sent at once: the second still waits while the first is in flight.
  const a = engine.prompt(paneId, "a")
  const b = engine.prompt(paneId, "b")
  expect(await engine.steer?.(paneId, "mine")).toBe(false)
  await Promise.all([a, b])
  await vi.waitFor(async () => expect(await steered()).toEqual(["a", "b"]), wait)
  await say(paneId, "go")
  await vi.waitFor(() => expect(replies()).toEqual(["held: a | b | go"]), wait)
}, 30_000)

test("Got6's own steer, refused by Codex, is dropped and not tried again in that turn; the owner's next message still goes into it", async () => {
  const paneId = await startAgent("fixer")
  const first = await say(paneId, "long 1000")
  await vi.waitFor(() => expect(taken()).toEqual([first]), wait)
  expect(await engine.steer?.(paneId, "nosteer save")).toBe(true)
  await vi.waitFor(async () => expect(await steered()).toEqual(["nosteer save"]), wait)
  await vi.waitFor(async () => expect(await engine.steer?.(paneId, "again")).toBe(false), wait)
  // The refused text is gone, not queued, and the owner's message does not wait for the turn to end.
  await say(paneId, "later")
  await vi.waitFor(async () => expect(await steered()).toEqual(["nosteer save", "later"]), wait)
  await say(paneId, "go")
  await vi.waitFor(() => expect(replies()).toEqual(["held: later | go"]), wait)
  expect(await starts()).toBe(1)
}, 30_000)

test("an owner message sent while Got6's own steer is about to be refused goes into the same turn", async () => {
  const paneId = await startAgent("fixer")
  const first = await say(paneId, "long 1000")
  await vi.waitFor(() => expect(taken()).toEqual([first]), wait)
  const own = engine.steer?.(paneId, "nosteer save")
  const mine = engine.prompt(paneId, "mine")
  expect(await own).toBe(true)
  await mine
  await vi.waitFor(async () => expect(await steered()).toEqual(["nosteer save", "mine"]), wait)
  await say(paneId, "go")
  await vi.waitFor(() => expect(replies()).toEqual(["held: mine | go"]), wait)
  expect(await starts()).toBe(1)
}, 30_000)
