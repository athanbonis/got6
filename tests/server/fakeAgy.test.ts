import { mkdtemp, rm } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { afterEach, beforeEach, expect, test, vi } from "vitest"
import { AGY_ASK_REFUSED_NOTE, AGY_HEADLESS, AGY_SIGN_IN_NOTE,agyHeadlessArgs } from "../../src/server/engine/antigravity/antigravityHeadless.js"
import { createMemoryEngineEvents, type EngineEvent } from "../../src/server/engine/engineEvents.js"
import { createMemoryEngineSessions, createMemoryEngineSpaces } from "../../src/server/engine/engineSessions.js"
import type { HeadlessAgent } from "../../src/server/engine/headless.js"
import { spawnOwnedProcess, type OwnedProcess } from "../../src/server/engine/ownedProcess.js"
import { createProcessEngine, type ProcessEngine } from "../../src/server/engine/processEngine.js"
import type { PermissionMode } from "../../src/shared/permissionMode.js"

// The process engine against a fake `agy` (a node script, never the real binary).
const FAKE_AGY = fileURLToPath(new URL("../fixtures/fake-agy.mjs", import.meta.url))
const FAKE_HEADLESS: HeadlessAgent = { ...AGY_HEADLESS, command: process.execPath, args: (resumeId, extra) => [FAKE_AGY, ...agyHeadlessArgs(resumeId, extra)] }

let dir: string
let engine: ProcessEngine
let pushed: EngineEvent[]
let exits: Promise<void>[]
let signedOut: boolean
let refuseDefault: boolean
let mode: PermissionMode

beforeEach(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), "got6-fake-agy-"))
  const events = createMemoryEngineEvents()
  pushed = []
  events.subscribe((event) => {
    pushed.push(event)
  })
  exits = []
  signedOut = false
  refuseDefault = false
  mode = "ask"
  const spawn = (command: string, args: readonly string[], cwd: string, env?: Readonly<Record<string, string>>): OwnedProcess => {
    const proc = spawnOwnedProcess(command, args, cwd, { ...env, ...(signedOut ? { FAKE_AGY_SIGNED_OUT: "1" } : {}), ...(refuseDefault ? { FAKE_AGY_REFUSE_DEFAULT: "1" } : {}) })
    exits.push(new Promise((resolve) => proc.onExit(() => resolve())))
    return proc
  }
  engine = createProcessEngine({ sessions: createMemoryEngineSessions(), spaces: createMemoryEngineSpaces(), events, spawn, headlessFor: (kind) => (kind === "antigravity" ? FAKE_HEADLESS : null), permissionModeOf: () => mode })
})

afterEach(async () => {
  engine.stopAll()
  await Promise.all(exits)
  await rm(dir, { recursive: true, force: true })
})

async function startAgent(name: string): Promise<string> {
  const space = await engine.createWorkspace("Garden", dir)
  if (!space.ok) throw new Error("no space")
  const tab = await engine.createTab(space.workspaceId, dir, name)
  if (!tab.ok) throw new Error("no tab")
  expect(await engine.startAgent(name, "antigravity", tab.paneId)).toEqual({ ok: true })
  return tab.paneId
}

const replies = (paneId: string): string[] => pushed.flatMap((event) => (event.kind === "reply" && event.paneId === paneId ? [event.text] : []))
const notes = (paneId: string): string[] => pushed.flatMap((event) => (event.kind === "note" && event.paneId === paneId ? [event.text] : []))

test("two messages in one process each get their reply; Ask runs in default mode", async () => {
  const paneId = await startAgent("fixer")
  await engine.prompt(paneId, "hello")
  await vi.waitFor(() => expect(replies(paneId)).toEqual(["echo: hello"]), { timeout: 10_000 })
  await engine.prompt(paneId, "whoami")
  await vi.waitFor(() => expect(replies(paneId)).toHaveLength(2), { timeout: 10_000 })
  expect(replies(paneId)[1]).toMatch(/, mode default$/)
  expect(pushed).toContainEqual({ kind: "status", paneId, status: "idle" })
}, 30_000)

test("a soft-denied tool shows as Blocked, needs you, and the turn still ends", async () => {
  const paneId = await startAgent("fixer")
  await engine.prompt(paneId, "deny npm test")
  await vi.waitFor(() => expect(replies(paneId)).toEqual(["I could not run it."]), { timeout: 10_000 })
  expect(notes(paneId)).toContainEqual(expect.stringMatching(/^Blocked, needs you: a tool call \(run_command\)/))
  expect(pushed.filter((event) => event.kind === "status" && event.paneId === paneId).at(-1)).toMatchObject({ status: "blocked" })
}, 30_000)

test("an error ends the process; the next message resumes the same conversation", async () => {
  mode = "edits"
  const paneId = await startAgent("fixer")
  await engine.prompt(paneId, "hello")
  await vi.waitFor(() => expect(replies(paneId)).toEqual(["echo: hello"]), { timeout: 10_000 })
  await engine.prompt(paneId, "fail")
  await vi.waitFor(() => expect(notes(paneId)).toContainEqual(expect.stringMatching(/exit code 1/)), { timeout: 10_000 })
  expect(notes(paneId)).toContain("The agent's turn ended with an error.")
  const first = pushed.find((event) => event.kind === "reply" && event.paneId === paneId)
  await engine.prompt(paneId, "whoami")
  await vi.waitFor(() => expect(replies(paneId)).toHaveLength(2), { timeout: 10_000 })
  expect(replies(paneId)[1]).toBe(`conversation ${first?.kind === "reply" ? first.sessionId : ""}, mode accept-edits`)
}, 30_000)

test("a CLI that refuses Ask's default mode does not start, and says to pick Edits or Auto", async () => {
  refuseDefault = true
  const paneId = await startAgent("fixer")
  await vi.waitFor(() => expect(notes(paneId)).toContain(AGY_ASK_REFUSED_NOTE), { timeout: 10_000 })
  await vi.waitFor(() => expect(notes(paneId)).toContainEqual(expect.stringMatching(/exit code 1/)), { timeout: 10_000 })
  expect(replies(paneId)).toEqual([])
}, 30_000)

test("without saved sign-in the owner is told how to sign in", async () => {
  signedOut = true
  const paneId = await startAgent("fixer")
  await vi.waitFor(() => expect(notes(paneId)).toContain(AGY_SIGN_IN_NOTE), { timeout: 10_000 })
  await vi.waitFor(() => expect(notes(paneId)).toContainEqual(expect.stringMatching(/exit code 1/)), { timeout: 10_000 })
}, 30_000)
