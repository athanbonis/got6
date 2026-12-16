import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { afterEach, beforeEach, expect, test, vi } from "vitest"
import { CODEX_HEADLESS } from "../../src/server/engine/codex/codexAppServer.js"
import type { ActivityStep } from "../../src/shared/activity.js"
import type { TurnTicket } from "../../src/server/engine/engine.js"
import { createMemoryEngineEvents, type EngineEvent } from "../../src/server/engine/engineEvents.js"
import { trackEngineHelpers } from "../../src/server/engine/engineReplies.js"
import { createMemoryEngineSessions, createMemoryEngineSpaces, type EngineSessions } from "../../src/server/engine/engineSessions.js"
import type { HeadlessAgent } from "../../src/server/engine/headless.js"
import { spawnOwnedProcess, type OwnedProcess } from "../../src/server/engine/ownedProcess.js"
import { createPermissionHost } from "../../src/server/permissions/permissionHost.js"
import { createPermissionRequests, type PermissionRequests } from "../../src/server/permissions/permissions.js"
import { createProcessEngine, type ProcessEngine } from "../../src/server/engine/processEngine.js"
import { createSubagentTracker } from "../../src/server/engine/subagents.js"

// Messages sent while a Codex turn runs, against the fake `codex app-server` (a node script, never the real CLI).
const FAKE_CODEX = fileURLToPath(new URL("../fixtures/fake-codex.mjs", import.meta.url))
const FAKE_HEADLESS: HeadlessAgent = { ...CODEX_HEADLESS, launch: () => ({ file: process.execPath, prefix: [FAKE_CODEX] }) }

let dir: string
let engine: ProcessEngine
let sessions: EngineSessions
let requests: PermissionRequests
let pushed: EngineEvent[]
let exits: Promise<void>[]
let log: string
let notes: string[]
let lead: string | null
let started: string[][]
const runEnv: Record<string, string> = {}

beforeEach(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), "got6-codex-steer-"))
  log = path.join(dir, "fake.log")
  notes = []
  lead = null
  started = []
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
    started.push([...args])
    const proc = spawnOwnedProcess(command, args, cwd, env)
    exits.push(new Promise((resolve) => proc.onExit(() => resolve())))
    return proc
  }
  sessions = createMemoryEngineSessions()
  const activity = { record: (_pane: string, _cwd: string, step: ActivityStep) => void notes.push("text" in step ? (step.text ?? "") : ""), ended: () => undefined, endTurn: () => "turn" }
  engine = createProcessEngine({ activity, sessions, spaces: createMemoryEngineSpaces(), events, spawn, headlessFor: (kind) => (kind === "codex" ? FAKE_HEADLESS : null), permissions: host, permissionModeOf: () => "auto", leadOf: (paneId) => paneId === lead, env: runEnv })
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
const replies = (paneId: string): string[] => pushed.flatMap((event) => (event.kind === "reply" && event.paneId === paneId ? [event.text] : []))
const taken = (): string[] => pushed.flatMap((event) => (event.kind === "taken" ? event.ids : []))
const inputs = async (): Promise<string[]> =>
  (await readFile(log, "utf8").catch(() => ""))
    .split(/\r?\n/)
    .filter((line) => line.startsWith("input: "))
    .map((line) => line.slice(7))

async function say(paneId: string, text: string, images?: readonly string[]): Promise<string> {
  const sent = await engine.prompt(paneId, text, images === undefined ? undefined : { images })
  if (!sent.ok || sent.pickup === undefined) throw new Error("not sent")
  return sent.pickup
}
const wait = { timeout: 10_000 }

async function picture(name: string): Promise<string> {
  const file = path.join(dir, name)
  await writeFile(file, "not really a picture")
  return file
}

test("a picture goes as a localImage input beside the text, on a new turn, with no path in the text", async () => {
  const paneId = await startAgent("fixer")
  const file = await picture("shot.png")
  await say(paneId, "look", [file])
  await vi.waitFor(() => expect(replies(paneId)).toEqual(["echo: look [image shot.png]"]), wait)
  expect(await inputs()).toEqual([JSON.stringify([{ type: "text", text: "look" }, { type: "localImage", path: file }])])
}, 30_000)

test("a picture reaches a held lead as a localImage too, while its own view_image tool stays off", async () => {
  const space = await engine.createWorkspace("Garden", dir)
  if (!space.ok) throw new Error("no space")
  const tab = await engine.createTab(space.workspaceId, dir, "Got6")
  if (!tab.ok) throw new Error("no tab")
  lead = tab.paneId
  expect(await engine.startAgent("Got6", "codex", tab.paneId, [])).toEqual({ ok: true })
  const file = await picture("shot.png")
  await say(tab.paneId, "look", [file])
  await vi.waitFor(() => expect(replies(tab.paneId)).toEqual(["echo: look [image shot.png]"]), wait)
  expect(await inputs()).toEqual([JSON.stringify([{ type: "text", text: "look" }, { type: "localImage", path: file }])])
  expect(started.at(-1)?.join(" ")).toContain("--disable shell_tool --disable view_image")
}, 30_000)

test("a picture goes the same way in a steer, and the steer is taken", async () => {
  const paneId = await startAgent("fixer")
  const file = await picture("two.png")
  const first = await say(paneId, "hold")
  await vi.waitFor(() => expect(taken()).toEqual([first]), wait)
  const second = await say(paneId, "note", [file])
  await vi.waitFor(() => expect(taken()).toEqual([first, second]), wait)
  const lines = await inputs()
  expect(lines.at(-1)).toBe(JSON.stringify([{ type: "text", text: "note" }, { type: "localImage", path: file }]))
  await say(paneId, "go")
  await vi.waitFor(() => expect(replies(paneId)).toEqual(["held: note [image two.png] | go"]), wait)
}, 30_000)

test("a picture that is gone is refused plainly when sent to an idle agent, and nothing reaches Codex", async () => {
  const paneId = await startAgent("fixer")
  await say(paneId, "hi")
  await vi.waitFor(() => expect(replies(paneId)).toEqual(["echo: hi"]), wait)
  const sent = await engine.prompt(paneId, "look", { images: [path.join(dir, "gone.png")] })
  expect(sent.ok).toBe(false)
  expect(await inputs()).toEqual([JSON.stringify([{ type: "text", text: "hi" }])])
}, 30_000)

test("a queued message whose picture went is refused with a note, never sent, and the next message still goes", async () => {
  const paneId = await startAgent("fixer")
  const file = await picture("soon.png")
  await say(paneId, "hold 400")
  await vi.waitFor(() => expect(taken()).toHaveLength(1), wait)
  // Queued behind the turn that is running (its file is not there: not steered either).
  const queued = await say(paneId, "later", [path.join(dir, "never.png")])
  await say(paneId, "after", [file])
  await vi.waitFor(() => expect(replies(paneId)).toContain("echo: after [image soon.png]"), wait)
  expect(taken()).not.toContain(queued)
  expect(JSON.stringify(await inputs())).not.toContain("never.png")
  expect(notes.join("\n")).toContain("A picture is gone")
}, 30_000)

test("a refused picture behind a running turn does not take that turn's reply: the reply comes once, as its own", async () => {
  const paneId = await startAgent("fixer")
  const running = await engine.prompt(paneId, "hold 400")
  if (!running.ok || running.turn === undefined) throw new Error("no ticket")
  await vi.waitFor(() => expect(taken()).toHaveLength(1), wait)
  await say(paneId, "later", [path.join(dir, "never.png")])
  await say(paneId, "after")
  await vi.waitFor(() => expect(replies(paneId)).toContain("echo: after"), wait)
  expect(replies(paneId)).toEqual(["held: ", "echo: after"])
  expect(engine.turnSaid?.(paneId, running.turn)).toEqual({ draft: null, reply: "held: ", done: true })
}, 30_000)
