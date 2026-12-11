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
import { createPoller, type Poller } from "../../src/server/engine/poller.js"
import { createProcessEngine } from "../../src/server/engine/processEngine.js"
import { createSettingsService, type SettingsService } from "../../src/server/settings/settingsService.js"
import { createMemorySettingsStore } from "../../src/server/settings/settingsStore.js"
import { openProfile } from "../../src/server/settings/profile.js"
import { openSpaceHomes } from "../../src/server/spaces/spaceHomes.js"
import { openStore, type Store } from "../../src/server/messages/store.js"
import { fakeEngine, sampleSnapshot, type FakeEngine } from "./fakes.js"
import { sessionHeaders } from "./session.js"

const KEY = "session-key-123"
const COOKIE = sessionHeaders(KEY)
const GO_AHEAD = "Yes, go ahead."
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
  dir = await mkdtemp(path.join(os.tmpdir(), "got6-hibernate-app-"))
  store = await openStore(dir)
})
afterEach(async () => {
  await app?.close()
  app = null
  await rm(dir, { recursive: true, force: true })
})

async function appFor(engine: FakeEngine | ReturnType<typeof createProcessEngine>, poller: Poller, extra: Record<string, unknown> = {}): Promise<FastifyInstance> {
  const spaceHomes = await openSpaceHomes(dir)
  const profile = await openProfile(dir, { readGitConfig: async () => "[user]\n  name = Ada Lovelace\n", userName: () => "ada" })
  const built = buildApp({ engine, store, poller, spaceHomes, profile, sessionKey: KEY, hookToken: "hook-token-456", webRoot: null, ...extra })
  const before = app
  app = built
  await before?.close()
  return built
}

// The app wiring: the hibernator runs on poller ticks, with the Settings switch and minutes.
function wired() {
  const engine = fakeEngine(sampleSnapshot())
  const calls: [string, string, number | undefined][] = []
  engine.hibernate = async (paneId, sessionId, minutes) => {
    calls.push([paneId, sessionId, minutes])
    return { ok: true, savedBytes: 1 }
  }
  const poller = createPoller(engine, store)
  const settings: SettingsService = createSettingsService({ store: createMemorySettingsStore(), sources: () => ({ user: {}, policy: {} }) })
  const clock = { at: 1_000_000 }
  return { engine, calls, poller, settings, clock }
}

test("wiring: with the setting on, an agent idle past the minutes is hibernated on a poller tick; a working or session-less one is not", async () => {
  const env = wired()
  await appFor(env.engine, env.poller, { got6Settings: env.settings, now: () => env.clock.at })
  await env.settings.change("cacheTtl", "5m")
  await env.settings.change("hibernateMinutes", 15)
  await env.poller.tick()
  env.clock.at += 14 * 60_000
  await env.poller.tick()
  expect(env.calls).toEqual([])
  env.clock.at += 2 * 60_000
  await env.poller.tick()
  expect(env.calls).toEqual([["w1:p1", "s-1", 15]])
})

test("wiring: with the 1h cache (the default) and a 15 minute setting it sleeps only after 60 minutes", async () => {
  const env = wired()
  await appFor(env.engine, env.poller, { got6Settings: env.settings, now: () => env.clock.at })
  await env.settings.change("hibernateMinutes", 15)
  await env.poller.tick()
  env.clock.at += 59 * 60_000
  await env.poller.tick()
  expect(env.calls).toEqual([])
  env.clock.at += 2 * 60_000
  await env.poller.tick()
  expect(env.calls).toEqual([["w1:p1", "s-1", 60]])
})

test("wiring: the switch off hibernates nothing however long it idles", async () => {
  const env = wired()
  await appFor(env.engine, env.poller, { got6Settings: env.settings, now: () => env.clock.at })
  await env.settings.change("hibernate", false)
  await env.poller.tick()
  env.clock.at += 600 * 60_000
  await env.poller.tick()
  expect(env.calls).toEqual([])
})

test("wiring: the minutes setting is read at each tick", async () => {
  const env = wired()
  await appFor(env.engine, env.poller, { got6Settings: env.settings, now: () => env.clock.at })
  await env.settings.change("cacheTtl", "5m")
  await env.settings.change("hibernateMinutes", 30)
  await env.poller.tick()
  env.clock.at += 20 * 60_000
  await env.poller.tick()
  expect(env.calls).toEqual([])
  env.clock.at += 11 * 60_000
  await env.poller.tick()
  expect(env.calls).toEqual([["w1:p1", "s-1", 30]])
})

// A real engine with a fake process: an agent that answered once and then slept.
async function sleepingAgent() {
  const events = createMemoryEngineEvents()
  const sessions = createMemoryEngineSessions(async () => undefined, [{ paneId: "m1", tabId: "t1", workspaceId: "w1", spaceLabel: "Garden", name: "fixer", agentType: "claude", cwd: "C:/work/garden", sessionId: "s1" }])
  const spawned: FakeProcess[] = []
  const refuse = { on: false }
  const engine = createProcessEngine({
    sessions,
    spaces: createMemoryEngineSpaces(),
    events,
    spawn: (command, args, cwd) => {
      if (refuse.on) throw new Error("claude was not found on PATH.")
      const proc = new FakeProcess(command, args, cwd)
      spawned.push(proc)
      return proc
    },
    headlessFor: (kind) => (kind === "claude" ? PLAIN_CLAUDE : null),
    memoryOf: async () => 250 * 1024 * 1024,
  })
  await engine.prompt("m1", "hi")
  spawned[0].emit(FIXTURE)
  await new Promise((resolve) => setTimeout(resolve, 0))
  const poller = createPoller(engine, store)
  const first = await poller.tick()
  const sessionId = first?.agents[0].sessionId ?? ""
  expect(sessionId).not.toBe("")
  const web = await appFor(engine, poller)
  const reply = await store.add({ kind: "reply", workspaceId: "w1", paneId: "m1", agentName: "fixer", agentType: "claude", text: "Done. Merge it?", transcriptPath: "", sessionId })
  expect(await engine.hibernate?.("m1", sessionId, 15)).toEqual({ ok: true, savedBytes: 250 * 1024 * 1024 })
  expect((await poller.tick())?.agents[0].sleeping).toEqual({ savedBytes: 250 * 1024 * 1024, afterMinutes: 15 })
  return { engine, poller, web, spawned, refuse, reply, sessionId }
}

const send = (web: FastifyInstance, payload: Record<string, unknown>) => web.inject({ method: "POST", url: "/api/messages", headers: COOKIE, payload })
const thumbsUp = (web: FastifyInstance, id: string) => web.inject({ method: "POST", url: `/api/messages/${encodeURIComponent(id)}/reactions`, headers: COOKIE, payload: { emoji: "👍" } })
const prompts = () => store.all().filter((message) => message.kind === "prompt")

test("a wake that cannot start answers an error and stores nothing, so the composer keeps the text; the retry delivers it once", async () => {
  const env = await sleepingAgent()
  env.refuse.on = true
  const failed = await send(env.web, { paneId: "m1", text: "please continue" })
  expect(failed.statusCode).toBeGreaterThanOrEqual(400)
  // Not delivered, not stored, still asleep.
  expect(env.spawned).toHaveLength(1)
  expect(prompts()).toEqual([])
  expect((await env.poller.tick())?.agents[0].sleeping).toBeDefined()
  env.refuse.on = false
  const retried = await send(env.web, { paneId: "m1", text: "please continue" })
  expect(retried.statusCode).toBe(200)
  expect(env.spawned).toHaveLength(2)
  expect(env.spawned[1].args).toEqual(expect.arrayContaining(["--resume", env.sessionId]))
  expect(env.spawned[1].written.filter((line) => line.includes("please continue"))).toHaveLength(1)
  expect(prompts()).toHaveLength(1)
  expect((await env.poller.tick())?.agents[0].sleeping).toBeUndefined()
})

test("a card answer (the 👍 go-ahead) to a sleeping agent wakes it on the same session and is delivered once", async () => {
  const env = await sleepingAgent()
  const [first, second] = await Promise.all([thumbsUp(env.web, env.reply.id), thumbsUp(env.web, env.reply.id)])
  expect([first.statusCode, second.statusCode].sort()).toEqual([200, 409])
  expect(env.spawned).toHaveLength(2)
  expect(env.spawned[1].args).toEqual(expect.arrayContaining(["--resume", env.sessionId]))
  expect(env.spawned[1].written.filter((line) => line.includes(GO_AHEAD))).toHaveLength(1)
  expect(env.spawned[0].written.filter((line) => line.includes(GO_AHEAD))).toHaveLength(0)
  expect((await thumbsUp(env.web, env.reply.id)).statusCode).toBe(409)
  expect(env.spawned[1].written.filter((line) => line.includes(GO_AHEAD))).toHaveLength(1)
})

test("a typed answer to a sleeping agent's question wakes the same session and is delivered once", async () => {
  const env = await sleepingAgent()
  const sent = await send(env.web, { paneId: "m1", text: "yes, merge it", replyTo: env.reply.id })
  expect(sent.statusCode).toBe(200)
  expect(env.spawned).toHaveLength(2)
  expect(env.spawned[1].args).toEqual(expect.arrayContaining(["--resume", env.sessionId]))
  expect(env.spawned[1].written.filter((line) => line.includes("yes, merge it"))).toHaveLength(1)
})

test("/api/resources reports what the sleeping agents' stopped processes held; nothing once they are awake", async () => {
  const env = await sleepingAgent()
  const resources = { read: async () => ({ total: { memBytes: 1, cpuPercent: 0, processes: 1 }, agents: [] }) }
  const web = await appFor(env.engine, env.poller, { resources })
  const body = (await web.inject({ method: "GET", url: "/api/resources", headers: COOKIE })).json()
  expect(body.hibernated).toEqual({ count: 1, savedBytes: 250 * 1024 * 1024, unknown: 0 })
  await send(web, { paneId: "m1", text: "wake" })
  await env.poller.tick()
  const awake = (await web.inject({ method: "GET", url: "/api/resources", headers: COOKIE })).json()
  expect(awake).not.toHaveProperty("hibernated")
})
