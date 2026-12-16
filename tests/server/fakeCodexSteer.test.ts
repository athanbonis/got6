import { mkdtemp, readFile, rm } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { afterEach, beforeEach, expect, test, vi } from "vitest"
import { CODEX_HEADLESS } from "../../src/server/engine/codex/codexAppServer.js"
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
const runEnv: Record<string, string> = {}

beforeEach(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), "got6-codex-steer-"))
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

const replies = (paneId: string): string[] => pushed.flatMap((event) => (event.kind === "reply" && event.paneId === paneId ? [event.text] : []))
const taken = (): string[] => pushed.flatMap((event) => (event.kind === "taken" ? event.ids : []))
const statuses = (): string[] => pushed.flatMap((event) => (event.kind === "status" ? [event.status] : []))
const steered = async (): Promise<string[]> =>
  (await readFile(log, "utf8").catch(() => ""))
    .split(/\r?\n/)
    .filter((line) => line.startsWith("steer: "))
    .map((line) => line.slice(7))
const methods = async (method: string): Promise<number> => (await readFile(log, "utf8").catch(() => "")).split(/\r?\n/).filter((line) => line === method).length

// Sends a message and returns the id its ✓✓ comes with.
async function say(paneId: string, text: string): Promise<string> {
  const sent = await engine.prompt(paneId, text)
  if (!sent.ok || sent.pickup === undefined) throw new Error("not sent")
  return sent.pickup
}
const wait = { timeout: 10_000 }

test("a message sent while a turn runs goes in at once and is taken when Codex accepts it, before the turn ends", async () => {
  const paneId = await startAgent("fixer")
  const first = await say(paneId, "hold")
  await vi.waitFor(() => expect(taken()).toEqual([first]), wait)
  const note = await say(paneId, "note")
  await vi.waitFor(() => expect(taken()).toEqual([first, note]), wait)
  expect(await steered()).toEqual(["note"])
  expect(replies(paneId)).toEqual([])
  expect(statuses().at(-1)).toBe("working")
  const go = await say(paneId, "go")
  await vi.waitFor(() => expect(replies(paneId)).toEqual(["held: note | go"]), wait)
  // Each one is taken once, and only one turn ever started.
  expect(taken()).toEqual([first, note, go])
  expect(await methods("turn/start")).toBe(1)
  await vi.waitFor(() => expect(statuses().at(-1)).toBe("idle"), wait)
}, 30_000)

test("one turn answers every message steered into it: each one's reply is that turn's", async () => {
  const paneId = await startAgent("fixer")
  const tickets: TurnTicket[] = []
  for (const text of ["hold", "note", "go"]) {
    const sent = await engine.prompt(paneId, text)
    if (!sent.ok || sent.turn === undefined) throw new Error("no ticket")
    tickets.push(sent.turn)
    if (text === "hold") await vi.waitFor(() => expect(taken()).toHaveLength(1), wait)
  }
  await vi.waitFor(() => expect(replies(paneId)).toHaveLength(1), wait)
  for (const ticket of tickets) expect(engine.turnSaid?.(paneId, ticket)).toEqual({ draft: null, reply: "held: note | go", done: true })
  // A later message is its own turn, answered by its own reply.
  const later = await engine.prompt(paneId, "later")
  if (!later.ok || later.turn === undefined) throw new Error("no ticket")
  await vi.waitFor(() => expect(engine.turnSaid?.(paneId, later.turn ?? tickets[0])).toEqual({ draft: null, reply: "echo: later", done: true }), wait)
}, 30_000)

test("a message sent before the turn's id is known waits for it, then goes in", async () => {
  const paneId = await startAgent("fixer")
  // Both are sent before the thread even exists.
  const first = await say(paneId, "hold")
  const early = await say(paneId, "early")
  await vi.waitFor(() => expect(taken()).toEqual([first, early]), wait)
  expect(await steered()).toEqual(["early"])
  await say(paneId, "go")
  await vi.waitFor(() => expect(replies(paneId)).toEqual(["held: early | go"]), wait)
}, 30_000)

test("two fast messages are steered one after the other, in order, and the turn answers both", async () => {
  const paneId = await startAgent("fixer")
  const first = await say(paneId, "hold")
  await vi.waitFor(() => expect(taken()).toEqual([first]), wait)
  const a = await say(paneId, "a")
  const b = await say(paneId, "b")
  await vi.waitFor(() => expect(taken()).toEqual([first, a, b]), wait)
  expect(await steered()).toEqual(["a", "b"])
  await say(paneId, "go")
  await vi.waitFor(() => expect(replies(paneId)).toEqual(["held: a | b | go"]), wait)
}, 30_000)

test("a steer Codex refuses stays first in line and runs as its own turn; later messages are not steered past it", async () => {
  const paneId = await startAgent("fixer")
  const first = await say(paneId, "hold 700")
  await vi.waitFor(() => expect(taken()).toEqual([first]), wait)
  const refused = await say(paneId, "nosteer one")
  const after = await say(paneId, "after")
  await vi.waitFor(() => expect(steered()).resolves.toEqual(["nosteer one"]), wait)
  // Not taken while it waits, and the one behind it was not tried.
  expect(taken()).toEqual([first])
  expect(await steered()).toEqual(["nosteer one"])
  await vi.waitFor(() => expect(replies(paneId)).toEqual(["held: ", "echo: nosteer one", "echo: after"]), wait)
  expect(taken()).toEqual([first, refused, after])
  expect(await methods("turn/start")).toBe(3)
}, 30_000)

test("a steer answered after the turn ended still counts: taken once, never sent again", async () => {
  const paneId = await startAgent("fixer")
  const first = await say(paneId, "hold")
  await vi.waitFor(() => expect(taken()).toEqual([first]), wait)
  const late = await say(paneId, "late")
  await vi.waitFor(() => expect(replies(paneId)).toEqual(["held: late"]), wait)
  await vi.waitFor(() => expect(taken()).toEqual([first, late]), wait)
  // A message sent behind it starts its turn only after that answer.
  const next = await say(paneId, "next")
  await vi.waitFor(() => expect(replies(paneId)).toEqual(["held: late", "echo: next"]), wait)
  expect(taken()).toEqual([first, late, next])
  expect(await methods("turn/start")).toBe(2)
}, 30_000)

test("a steer refused after the turn ended runs as its own turn, once, before later messages", async () => {
  const paneId = await startAgent("fixer")
  const first = await say(paneId, "hold")
  await vi.waitFor(() => expect(taken()).toEqual([first]), wait)
  const lost = await say(paneId, "latefail")
  const next = await say(paneId, "next")
  await vi.waitFor(() => expect(replies(paneId)).toEqual(["held: ", "echo: latefail", "echo: next"]), wait)
  expect(taken()).toEqual([first, lost, next])
}, 30_000)

test("a turn that fails or is interrupted with steered messages in it ends them with it; they are not sent again", async () => {
  for (const ending of ["fail", "interrupt"]) {
    const paneId = await startAgent(`fixer-${ending}`)
    const first = await say(paneId, "hold")
    await vi.waitFor(() => expect(taken()).toContain(first), wait)
    const noted = await say(paneId, "note")
    await vi.waitFor(() => expect(taken()).toContain(noted), wait)
    await say(paneId, ending)
    await vi.waitFor(() => expect(pushed).toContainEqual(expect.objectContaining({ kind: "note", paneId, text: "The agent's turn ended with an error." })), wait)
    expect(replies(paneId)).toEqual(["held: note | " + ending])
    const after = await say(paneId, "after")
    await vi.waitFor(() => expect(replies(paneId)).toEqual(["held: note | " + ending, "echo: after"]), wait)
    expect(taken()).toContain(after)
    expect(await methods("turn/start")).toBe(2)
    await engine.stopRun(paneId)
    pushed = []
    await rm(log, { force: true })
  }
}, 60_000)

test("when the process dies without answering a steer, the message is not sent again", async () => {
  const paneId = await startAgent("fixer")
  const first = await say(paneId, "hold")
  await vi.waitFor(() => expect(taken()).toEqual([first]), wait)
  const lost = await say(paneId, "crash")
  await vi.waitFor(() => expect(pushed).toContainEqual(expect.objectContaining({ kind: "note", paneId, text: expect.stringMatching(/exit code 3/) })), wait)
  expect(taken()).not.toContain(lost)
  const back = await say(paneId, "back")
  await vi.waitFor(() => expect(replies(paneId)).toEqual(["echo: back"]), wait)
  expect(taken()).toContain(back)
  expect(replies(paneId).join(" ")).not.toContain("crash")
  expect(await steered()).toEqual(["crash"])
}, 30_000)

test("a slash command keeps a turn of its own and nothing after it is steered past it", async () => {
  const paneId = await startAgent("fixer")
  const first = await say(paneId, "hold 700")
  await vi.waitFor(() => expect(taken()).toEqual([first]), wait)
  await say(paneId, "/review the code")
  await say(paneId, "after")
  // Still in the first turn: neither was tried as a steer.
  await new Promise((resolve) => setTimeout(resolve, 200))
  expect(await steered()).toEqual([])
  await vi.waitFor(() => expect(replies(paneId)).toEqual(["held: ", "echo: $review the code", "echo: after"]), wait)
}, 30_000)

test("with an Allow card waiting, a message is kept and goes on in its own turn after the answer", async () => {
  const paneId = await startAgent("fixer")
  const first = await say(paneId, "ask npm test")
  await vi.waitFor(() => expect(requests.pending()).toHaveLength(1), wait)
  const second = await say(paneId, "next")
  requests.answer(requests.pending()[0]?.id ?? "", "allow")
  await vi.waitFor(() => expect(replies(paneId)).toEqual(["ran npm test", "echo: next"]), wait)
  expect(taken()).toEqual([first, second])
}, 30_000)
