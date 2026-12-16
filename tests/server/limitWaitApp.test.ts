import { readFileSync } from "node:fs"
import { mkdtemp, rm } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import type { FastifyInstance } from "fastify"
import { afterEach, beforeEach, expect, test } from "vitest"
import { buildApp } from "../../src/server/http/app.js"
import { CLAUDE_HEADLESS } from "../../src/server/engine/claude/claudeHeadless.js"
import { createMemoryEngineEvents } from "../../src/server/engine/engineEvents.js"
import { createMemoryEngineSessions, createMemoryEngineSpaces } from "../../src/server/engine/engineSessions.js"
import type { OwnedProcess } from "../../src/server/engine/ownedProcess.js"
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
  await settle()
  await env.engine.prompt("m1", "more")
  const sessionId = (await env.engine.snapshot())!.agents[0]!.sessionId!
  proc.emit(line({ type: "rate_limit_event", rate_limit_info: { status: "rejected", resetsAt: resetsAt / 1000, rateLimitType: "five_hour" } }))
  proc.emit(line({ type: "result", subtype: "success", is_error: true, result: "", session_id: sessionId, uuid: "r-limit" }))
  await settle()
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
  await first.tickAt(reset)
  expect(first.typed()).toBe(0)
  // Closed while it waited; the reset passes meanwhile.
  const second = await running(reset + 90 * MINUTE, first.disk.waits, sessionId)
  await second.tickAt(second.clock.at + 1)
  expect(second.typed()).toBe(1)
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
  await settle()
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
