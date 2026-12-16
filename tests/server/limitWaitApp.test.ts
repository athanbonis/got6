import { readFileSync } from "node:fs"
import { mkdtemp, rm } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"
import type { FastifyInstance } from "fastify"
import { afterEach, beforeEach, expect, test, vi } from "vitest"
import { buildApp } from "../../src/server/http/app.js"
import { CLAUDE_HEADLESS } from "../../src/server/engine/claude/claudeHeadless.js"
import { CODEX_HEADLESS } from "../../src/server/engine/codex/codexAppServer.js"
import { createMemoryEngineEvents } from "../../src/server/engine/engineEvents.js"
import { createMemoryEngineSessions, createMemoryEngineSpaces } from "../../src/server/engine/engineSessions.js"
import { spawnOwnedProcess, type OwnedProcess } from "../../src/server/engine/ownedProcess.js"
import type { HeadlessAgent } from "../../src/server/engine/headless.js"
import { notebookSaveAsk } from "../../src/server/handover/handoverText.js"
import { PROVIDER_LIMIT_NOTE } from "../../src/server/engine/headless.js"
import { CARRY_ON_TEXT } from "../../src/server/engine/limitWait.js"
import type { LimitWait } from "../../src/server/engine/limitWait.js"
import { createPoller, type Poller } from "../../src/server/engine/poller.js"
import { createProcessEngine } from "../../src/server/engine/processEngine.js"
import { createSettingsService } from "../../src/server/settings/settingsService.js"
import { createMemorySettingsStore } from "../../src/server/settings/settingsStore.js"
import { openProfile } from "../../src/server/settings/profile.js"
import { openSpaceHomes } from "../../src/server/spaces/spaceHomes.js"
import { openStore, type Store } from "../../src/server/messages/store.js"
import { sessionHeaders } from "./session.js"

const KEY = "session-key-123"
const COOKIE = sessionHeaders(KEY)
const FIXTURE = readFileSync(new URL("../fixtures/claude-stream.jsonl", import.meta.url), "utf8")
const PLAIN_CLAUDE: typeof CLAUDE_HEADLESS = { ...CLAUDE_HEADLESS, tokenArgs: undefined, tokenEnv: undefined, compactHookArgs: undefined, compactionPoint: undefined } as never

class FakeProcess implements OwnedProcess {
  written: string[] = []
  inputClosed = false
  killed = false
  private output: ((chunk: string) => void)[] = []
  private exit: ((code: number | null, error: string | null) => void)[] = []
  constructor(
    readonly command: string,
    readonly args: readonly string[],
    readonly cwd: string,
  ) {}
  write(text: string): boolean {
    if (this.inputClosed) return false
    this.written.push(text)
    return true
  }
  closeInput(): void {
    this.inputClosed = true
  }
  async kill(): Promise<void> {
    this.killed = true
    this.end(null, null)
  }
  killNow(): void {
    this.end(null, null)
  }
  onOutput(listener: (chunk: string) => void): void {
    this.output.push(listener)
  }
  onExit(listener: (code: number | null, error: string | null) => void): void {
    this.exit.push(listener)
  }
  emit(chunk: string): void {
    for (const listener of this.output) listener(chunk)
  }
  end(code: number | null, error: string | null): void {
    this.inputClosed = true
    for (const listener of this.exit) listener(code, error)
  }
}

let dir: string
let store: Store
let app: FastifyInstance | null = null

beforeEach(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), "got6-limit-app-"))
  store = await openStore(dir)
})
afterEach(async () => {
  await app?.close()
  app = null
  await rm(dir, { recursive: true, force: true })
})

async function appFor(engine: ReturnType<typeof createProcessEngine>, poller: Poller, extra: Record<string, unknown> = {}): Promise<FastifyInstance> {
  const spaceHomes = await openSpaceHomes(dir)
  const profile = await openProfile(dir, { readGitConfig: async () => "[user]\n  name = Ada Lovelace\n", userName: () => "ada" })
  const built = buildApp({ engine, store, poller, spaceHomes, profile, sessionKey: KEY, hookToken: "hook-token-456", webRoot: null, ...extra })
  const before = app
  app = built
  await before?.close()
  return built
}


const MINUTE = 60_000
const line = (value: unknown): string => `${JSON.stringify(value)}\n`
const settle = () => new Promise((resolve) => setTimeout(resolve, 0))
// For anything that comes after a write to disk: a turn of the event loop is not always enough.
const until = (check: () => void | Promise<void>) => vi.waitFor(check, { timeout: 5_000, interval: 5 })

// The real engine on a fake process and a fake clock; saved: the waits on disk, so a second one is a restart.
async function running(at: number, saved: LimitWait[] = [], sessionId = "s1") {
  const events = createMemoryEngineEvents()
  const spawned: FakeProcess[] = []
  const engine = createProcessEngine({
    sessions: createMemoryEngineSessions(async () => undefined, [{ paneId: "m1", tabId: "t1", workspaceId: "w1", spaceLabel: "Garden", name: "fixer", agentType: "claude", cwd: "C:/work/garden", sessionId }]),
    spaces: createMemoryEngineSpaces(),
    events,
    spawn: (command, args, cwd) => {
      const proc = new FakeProcess(command, args, cwd)
      spawned.push(proc)
      return proc
    },
    headlessFor: (kind) => (kind === "claude" ? PLAIN_CLAUDE : null),
  })
  const poller = createPoller(engine, store)
  const clock = { at }
  const disk = { waits: saved }
  const settings = createSettingsService({ store: createMemorySettingsStore(), sources: () => ({ user: {}, policy: {} }) })
  const web = await appFor(engine, poller, { now: () => clock.at, got6Settings: settings, replies: { events, linked: () => true }, limitWaits: { initial: saved, save: async (waits: readonly LimitWait[]) => void (disk.waits = structuredClone([...waits])) } })
  await poller.tick()
  const state = async () => (await web.inject({ url: "/api/state", headers: COOKIE })).json()
  const tickAt = async (time: number) => {
    clock.at = time
    await poller.tick()
    await settle()
  }
  const typed = () => spawned.flatMap((proc) => proc.written).filter((text) => text.includes(CARRY_ON_TEXT)).length
  return { engine, web, spawned, disk, state, tickAt, typed, clock }
}

async function stopAtLimit(env: Awaited<ReturnType<typeof running>>, resetsAt: number) {
  expect(await env.engine.prompt("m1", "hi")).toMatchObject({ ok: true })
  const proc = env.spawned.at(-1)!
  proc.emit(FIXTURE)
  await until(async () => expect((await env.engine.snapshot())!.agents[0]).toMatchObject({ status: "idle", sessionId: expect.any(String) }))
  await env.engine.prompt("m1", "more")
  const sessionId = (await env.engine.snapshot())!.agents[0]!.sessionId!
  proc.emit(line({ type: "rate_limit_event", rate_limit_info: { status: "rejected", resetsAt: resetsAt / 1000, rateLimitType: "five_hour" } }))
  proc.emit(line({ type: "result", subtype: "success", is_error: true, result: "", session_id: sessionId, uuid: "r-limit" }))
  // On disk, and its note in the chat.
  await until(() => expect(env.disk.waits).toMatchObject([{ phase: "waiting" }]))
  await until(() => expect(store.notes().find((one) => one.limit !== undefined)).toBeDefined())
  return sessionId
}

test("a limit stop shows in the state and the chat, and goes on once after the reset, also over a restart", async () => {
  const start = Date.now()
  const reset = Math.ceil(start / 1000) * 1000 + 30 * MINUTE
  const first = await running(start)
  const sessionId = await stopAtLimit(first, reset)
  await first.tickAt(start)
  const shown = await first.state()
  expect(shown.agents[0]).toMatchObject({ status: "idle", limitWait: { at: new Date(reset + MINUTE).toISOString() } })
  const note = store.notes().find((one) => one.limit !== undefined)
  expect(note).toMatchObject({ paneId: "m1", limit: { id: shown.agents[0].limitWait.id } })
  expect(note?.text).toMatch(/^Usage limit reached\. Goes on by itself/)
  // At the reset, before its minute of grace: the poll ran and it still waits, with nothing typed.
  await first.tickAt(reset)
  expect(first.disk.waits).toMatchObject([{ phase: "waiting" }])
  expect((await first.state()).agents[0].limitWait).toBeDefined()
  expect(first.typed()).toBe(0)
  // Closed while it waited; the reset passes meanwhile.
  const second = await running(reset + 90 * MINUTE, first.disk.waits, sessionId)
  await second.tickAt(second.clock.at + 1)
  await until(() => expect(second.typed()).toBe(1))
  // Saved as going, before it was typed; later polls type nothing more.
  expect(second.disk.waits).toMatchObject([{ phase: "going", own: true }])
  await second.tickAt(second.clock.at + 10 * MINUTE)
  expect(second.typed()).toBe(1)
  expect((await second.state()).agents[0].limitWait).toBeUndefined()
})

test("Cancel in the chat stops it; a second one is 404", async () => {
  const start = Date.now()
  const reset = Math.ceil(start / 1000) * 1000 + 30 * MINUTE
  const env = await running(start)
  await stopAtLimit(env, reset)
  const url = `/api/limit-waits/${(await env.state()).agents[0].limitWait.id}`
  expect((await env.web.inject({ method: "DELETE", url, headers: COOKIE })).statusCode).toBe(204)
  expect((await env.web.inject({ method: "DELETE", url, headers: COOKIE })).statusCode).toBe(404)
  // Saved as cancelled, so the polls past the reset have nothing to type.
  await until(() => expect(env.disk.waits).toMatchObject([{ cancelled: true }]))
  await env.tickAt(reset + 10 * MINUTE)
  await env.tickAt(reset + 20 * MINUTE)
  expect(env.typed()).toBe(0)
})

test("the owner's message goes at once, and nothing is typed after it", async () => {
  const start = Date.now()
  const reset = Math.ceil(start / 1000) * 1000 + 30 * MINUTE
  const env = await running(start)
  const sessionId = await stopAtLimit(env, reset)
  const sent = await env.web.inject({ method: "POST", url: "/api/messages", headers: COOKIE, payload: { paneId: "m1", text: "try now" } })
  expect(sent.statusCode).toBeLessThan(300)
  env.spawned.at(-1)!.emit(line({ type: "result", subtype: "success", is_error: false, result: "Done.", session_id: sessionId, uuid: "r-ok" }))
  // Its answer is stored and the wait is off disk, so the polls past the reset have nothing to type.
  // Its turn is over and the wait is off disk, so the polls past the reset have nothing to type.
  await until(async () => expect((await env.engine.snapshot())!.agents[0]!.status).toBe("idle"))
  await until(() => expect(env.disk.waits).toEqual([]))
  await env.tickAt(reset + 10 * MINUTE)
  expect(env.typed()).toBe(0)
})

test("an agent on an API provider gets a note and no wait", async () => {
  const events = createMemoryEngineEvents()
  const spawned: FakeProcess[] = []
  const seen: string[] = []
  events.subscribe((event) => void seen.push(event.kind === "note" ? event.text : event.kind))
  const engine = createProcessEngine({
    sessions: createMemoryEngineSessions(async () => undefined, [{ paneId: "m1", tabId: "t1", workspaceId: "w1", spaceLabel: "Garden", name: "fixer", agentType: "claude", cwd: "C:/work/garden", sessionId: "s1" }]),
    spaces: createMemoryEngineSpaces(),
    events,
    spawn: (command, args, cwd) => {
      const proc = new FakeProcess(command, args, cwd)
      spawned.push(proc)
      return proc
    },
    headlessFor: (kind) => (kind === "claude" ? PLAIN_CLAUDE : null),
    providerOf: () => ({ ok: true, env: {}, secret: null, label: "OpenRouter", provider: { id: "openrouter", modelSet: true } }),
  })
  expect(await engine.prompt("m1", "hi")).toMatchObject({ ok: true })
  spawned[0]!.emit(line({ type: "rate_limit_event", rate_limit_info: { status: "rejected" } }))
  spawned[0]!.emit(line({ type: "result", subtype: "success", is_error: true, result: "", session_id: "s1", uuid: "r" }))
  await settle()
  expect(seen).toContain(PROVIDER_LIMIT_NOTE)
  expect(seen).not.toContain("limit")
})

// The fake `codex app-server`, never the real one: Got6 asks for the notebook mid-turn, and the limit stops that turn.
test("Codex: a usage limit during the notebook save before compaction: the ask goes once more, with the one carry-on message", async () => {
  const fake: HeadlessAgent = { ...CODEX_HEADLESS, launch: () => ({ file: process.execPath, prefix: [fileURLToPath(new URL("../fixtures/fake-codex.mjs", import.meta.url))] }) }
  const log = path.join(dir, "fake.log")
  const events = createMemoryEngineEvents()
  const exits: Promise<void>[] = []
  const engine = createProcessEngine({
    sessions: createMemoryEngineSessions(),
    spaces: createMemoryEngineSpaces(),
    events,
    spawn: (command, args, cwd, env) => {
      const proc = spawnOwnedProcess(command, args, cwd, env)
      exits.push(new Promise((resolve) => proc.onExit(() => resolve())))
      return proc
    },
    headlessFor: (kind) => (kind === "codex" ? fake : null),
    env: { FAKE_CODEX_LOG: log, FAKE_CODEX_LIMIT_ON_STEER: "1" },
  })
  const poller = createPoller(engine, store)
  const clock = { at: Date.now() }
  const settings = createSettingsService({ store: createMemorySettingsStore(), sources: () => ({ user: {}, policy: {} }) })
  let saved: LimitWait[] = []
  await appFor(engine, poller, { now: () => clock.at, got6Settings: settings, replies: { events, linked: () => true }, limitWaits: { initial: [], save: async (waits: readonly LimitWait[]) => void (saved = structuredClone([...waits])) } })
  const logged = (start: string) => readFileSync(log, "utf8").split(/\r?\n/).filter((entry) => entry.startsWith(start))
  const ask = notebookSaveAsk(null, true)
  const space = await engine.createWorkspace("Garden", dir)
  if (!space.ok) throw new Error("no space")
  try {
    const tab = await engine.createTab(space.workspaceId, dir, "fixer")
    if (!tab.ok) throw new Error("no tab")
    expect(await engine.startAgent("fixer", "codex", tab.paneId, [])).toEqual({ ok: true })
    await poller.tick()
    expect(await engine.prompt(tab.paneId, "long 2000,8500")).toMatchObject({ ok: true })
    await vi.waitFor(() => expect(saved).toMatchObject([{ phase: "waiting" }]), { timeout: 10_000 })
    expect(logged("steer: ")).toEqual([`steer: ${ask}`])
    await poller.tick()
    expect(logged("turn/start")).toHaveLength(1)

    clock.at += 16 * MINUTE
    await poller.tick()
    await vi.waitFor(() => expect(logged("input: ").filter((entry) => entry.includes(CARRY_ON_TEXT))).toHaveLength(1), { timeout: 10_000 })
    const carried = logged("input: ").find((entry) => entry.includes(CARRY_ON_TEXT))!
    expect(carried.split(ask)).toHaveLength(2)
    await vi.waitFor(() => expect(saved).toEqual([]), { timeout: 10_000 })

    clock.at += 16 * MINUTE
    await poller.tick()
    expect(logged("steer: ")).toHaveLength(1)
    expect(logged("turn/start")).toHaveLength(2)
    // The chat keeps the short message only.
    const prompts = store.all().flatMap((message) => (message.kind === "prompt" ? [message.text] : []))
    expect(prompts).toContain(CARRY_ON_TEXT)
    expect(prompts.join("\n")).not.toContain("save_notebook")
  } finally {
    await engine.closeWorkspace(space.workspaceId)
    await Promise.all(exits)
  }
})
