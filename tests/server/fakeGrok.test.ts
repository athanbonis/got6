import { mkdtemp, rm } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { afterEach, beforeEach, expect, test, vi } from "vitest"
import { createMemoryEngineEvents, type EngineEvent } from "../../src/server/engine/engineEvents.js"
import { createMemoryEngineSessions, createMemoryEngineSpaces, type EngineSessions } from "../../src/server/engine/engineSessions.js"
import { GROK_HEADLESS, GROK_NO_ASK_NOTE, GROK_NO_RESUME_NOTE, GROK_SIGN_IN_NOTE, GROK_WEB_STOPPED_NOTE, GROK_WRITE_STOPPED_NOTE, grokArgs, grokLaunch } from "../../src/server/engine/grok/grokAcp.js"
import type { HeadlessAgent } from "../../src/server/engine/headless.js"
import { spawnOwnedProcess, type OwnedProcess } from "../../src/server/engine/ownedProcess.js"
import { createPermissionHost } from "../../src/server/permissions/permissionHost.js"
import { createPermissionRequests, type PermissionRequests } from "../../src/server/permissions/permissions.js"
import { createProcessEngine, type ProcessEngine } from "../../src/server/engine/processEngine.js"

// The whole process engine against a fake `grok agent stdio` (a node script, never the real CLI).
const FAKE_GROK = fileURLToPath(new URL("../fixtures/fake-grok.mjs", import.meta.url))
const FAKE_HEADLESS: HeadlessAgent = { ...GROK_HEADLESS, launch: () => ({ file: process.execPath, prefix: [FAKE_GROK] }) }

let dir: string
let engine: ProcessEngine
let sessions: EngineSessions
let requests: PermissionRequests
let pushed: EngineEvent[]
let exits: Promise<void>[]
const runEnv: Record<string, string> = {}

beforeEach(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), "got6-fake-grok-"))
  const events = createMemoryEngineEvents()
  pushed = []
  events.subscribe((event) => {
    pushed.push(event)
  })
  requests = createPermissionRequests()
  const host = createPermissionHost({ requests, dir, url: () => "http://127.0.0.1:9/unused" })
  exits = []
  for (const key of Object.keys(runEnv)) delete runEnv[key]
  const spawn = (command: string, args: readonly string[], cwd: string, env?: Readonly<Record<string, string>>): OwnedProcess => {
    const proc = spawnOwnedProcess(command, args, cwd, env)
    exits.push(new Promise((resolve) => proc.onExit(() => resolve())))
    return proc
  }
  sessions = createMemoryEngineSessions()
  engine = createProcessEngine({ sessions, spaces: createMemoryEngineSpaces(), events, spawn, headlessFor: (kind) => (kind === "grok" ? FAKE_HEADLESS : null), permissions: host, permissionModeOf: () => "auto", env: runEnv })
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
  expect(await engine.startAgent(name, "grok", tab.paneId, [])).toEqual({ ok: true })
  return tab.paneId
}

const replies = (paneId: string): string[] => pushed.flatMap((event) => (event.kind === "reply" && event.paneId === paneId ? [event.text] : []))
const noted = (paneId: string, text: string | RegExp) => expect.objectContaining({ kind: "note", paneId, text: typeof text === "string" ? text : expect.stringMatching(text) })

test("arguments: agent stdio only, a bad session id is refused", () => {
  expect(grokArgs(null, [])).toEqual(["agent", "stdio"])
  expect(grokArgs("grk-1", [])).toEqual(["agent", "stdio"])
  expect(() => grokArgs("../x", [])).toThrow()
})

test("grok is not found in an empty PATH", () => {
  expect(grokLaunch({ PATH: "" }, "linux")).toBeNull()
})

test("a message starts the session in ask mode and comes back as one reply", async () => {
  const paneId = await startAgent("reader")
  expect(await engine.prompt(paneId, "hello")).toMatchObject({ ok: true })
  await vi.waitFor(() => expect(replies(paneId)).toEqual(["echo: hello"]), { timeout: 10_000 })
  expect(sessions.list()[0].sessionId).toBe("grk-1")
  await engine.prompt(paneId, "args")
  await vi.waitFor(() => expect(replies(paneId).at(-1)).toBe("args: agent stdio mode: ask"), { timeout: 10_000 })
  expect(pushed.at(-1)).toMatchObject({ kind: "status", status: "idle" })
}, 30_000)

test("a read tool call is fine and no card is ever shown", async () => {
  const paneId = await startAgent("reader")
  await engine.prompt(paneId, "read")
  await vi.waitFor(() => expect(replies(paneId)).toEqual(["read a.ts"]), { timeout: 10_000 })
  expect(requests.pending()).toEqual([])
}, 30_000)

test("a permission request is rejected without a card, and says so", async () => {
  const paneId = await startAgent("reader")
  await engine.prompt(paneId, "perm")
  await vi.waitFor(() => expect(replies(paneId)).toEqual(["answer: no"]), { timeout: 10_000 })
  expect(requests.pending()).toEqual([])
  expect(pushed).toContainEqual(noted(paneId, /^Got6 blocked one of this agent's tool calls \(Command\)\.$/))
}, 30_000)

test("Got6 offers no file writing or terminal: such a request is refused", async () => {
  const paneId = await startAgent("reader")
  await engine.prompt(paneId, "fs")
  await vi.waitFor(() => expect(replies(paneId)).toEqual(["fs: -32601"]), { timeout: 10_000 })
}, 30_000)

test("a write tool call stops the run and nothing is shown as a reply", async () => {
  const paneId = await startAgent("reader")
  await engine.prompt(paneId, "edit")
  await vi.waitFor(() => expect(pushed).toContainEqual(noted(paneId, GROK_WRITE_STOPPED_NOTE)), { timeout: 10_000 })
  expect(replies(paneId)).toEqual([])
  // Setup tells what really happens: writes are stopped, so the adapter must say read-only.
  expect(GROK_HEADLESS.readOnly).toBe(true)
}, 30_000)

test("a web fetch tool call stops the run: web reads are off", async () => {
  const paneId = await startAgent("reader")
  await engine.prompt(paneId, "web")
  await vi.waitFor(() => expect(pushed).toContainEqual(noted(paneId, GROK_WEB_STOPPED_NOTE)), { timeout: 10_000 })
  expect(replies(paneId)).toEqual([])
}, 30_000)

test("no ask mode offered: it refuses to run and says why", async () => {
  runEnv.FAKE_GROK_NOASK = "1"
  const paneId = await startAgent("reader")
  await engine.prompt(paneId, "hello")
  await vi.waitFor(() => expect(pushed).toContainEqual(noted(paneId, GROK_NO_ASK_NOTE)), { timeout: 10_000 })
  expect(replies(paneId)).toEqual([])
}, 30_000)

test("a failed sign-in says to sign in", async () => {
  runEnv.FAKE_GROK_NOAUTH = "1"
  const paneId = await startAgent("reader")
  await engine.prompt(paneId, "hello")
  await vi.waitFor(() => expect(pushed).toContainEqual(noted(paneId, GROK_SIGN_IN_NOTE)), { timeout: 10_000 })
  expect(replies(paneId)).toEqual([])
}, 30_000)

test("no sign-in method offered says to sign in", async () => {
  runEnv.FAKE_GROK_METHODS = ""
  const paneId = await startAgent("reader")
  await engine.prompt(paneId, "hello")
  await vi.waitFor(() => expect(pushed).toContainEqual(noted(paneId, GROK_SIGN_IN_NOTE)), { timeout: 10_000 })
}, 30_000)

test("after a crash the next message loads the same session; its replayed history is not a reply", async () => {
  const paneId = await startAgent("reader")
  await engine.prompt(paneId, "crash")
  await vi.waitFor(() => expect(pushed).toContainEqual(noted(paneId, /exit code 3/)), { timeout: 10_000 })
  await engine.prompt(paneId, "back")
  await vi.waitFor(() => expect(replies(paneId)).toEqual(["echo: back"]), { timeout: 10_000 })
  expect(sessions.list()[0].sessionId).toBe("grk-1")
}, 30_000)

test("a resume the agent cannot do is refused, not turned into a new session", async () => {
  runEnv.FAKE_GROK_NOLOAD = "1"
  const paneId = await startAgent("reader")
  await engine.prompt(paneId, "crash")
  await vi.waitFor(() => expect(pushed).toContainEqual(noted(paneId, /exit code 3/)), { timeout: 10_000 })
  await engine.prompt(paneId, "back")
  await vi.waitFor(() => expect(pushed).toContainEqual(noted(paneId, GROK_NO_RESUME_NOTE)), { timeout: 10_000 })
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
