import { rm } from "node:fs/promises"
import path from "node:path"
import type { FastifyInstance } from "fastify"
import { afterEach, beforeEach, expect, test } from "vitest"
import { buildApp } from "../../src/server/http/app.js"
import { createHeldPrompts, type HeldPrompts } from "../../src/server/updates/heldPrompts.js"
import { LEAD_HEADER } from "../../src/server/core/leadHeader.js"
import { createPoller, type Poller } from "../../src/server/engine/poller.js"
import type { ApplyResult } from "../../src/server/updates/selfUpdate.js"
import { openStore, type Store } from "../../src/server/messages/store.js"
import { openSpaceHomes } from "../../src/server/spaces/spaceHomes.js"
import { openProfile } from "../../src/server/settings/profile.js"
import { sessionHeaders } from "./session.js"
import { fakeEngine, sampleSnapshot, withStatus, type FakeEngine } from "./fakes.js"
import { tempDir } from "./tempDir.js"

const KEY = "session-key-123"
const COOKIE = sessionHeaders(KEY)

let dir: string
let store: Store
let engine: FakeEngine
let poller: Poller
let app: FastifyInstance | null
let held: HeldPrompts
let restarts: number
let applyResult: ApplyResult
let saveFails: boolean

beforeEach(async () => {
  dir = await tempDir("got6-app-update-")
  store = await openStore(dir)
  // beta works, so an update waits.
  engine = fakeEngine(sampleSnapshot())
  poller = createPoller(engine, store)
  await poller.tick()
  app = null
  restarts = 0
  applyResult = { ok: true, changed: true }
  saveFails = false
  held = createHeldPrompts(async () => {
    if (saveFails) throw new Error("disk full")
  })
})
afterEach(async () => {
  await app?.close()
  await rm(dir, { recursive: true, force: true })
})

async function start(autoUpdate = false, restartWaitMs?: number): Promise<FastifyInstance> {
  const built = buildApp({
    engine,
    spaceHomes: await openSpaceHomes(dir),
    profile: await openProfile(dir, { readGitConfig: async () => "", userName: () => "ada" }),
    store,
    poller,
    sessionKey: KEY,
    hookToken: "hook-token",
    webRoot: null,
    updates: {
      mode: "app",
      buildId: "abc-1",
      channel: () => "stable",
      autoUpdate: () => autoUpdate,
      check: async () => ({ ok: true, found: { channel: "stable", available: true, current: "v1.0.0", next: "v1.1.0" } }),
      apply: async () => applyResult,
      restart: () => void restarts++,
      restartable: true,
      held,
      log: () => undefined,
      checkEveryMs: 60 * 60 * 1000,
    },
    ...(restartWaitMs === undefined ? {} : { restartWaitMs }),
  })
  app = built
  await built.ready()
  await settle()
  return built
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 20))
async function poll(): Promise<void> {
  await poller.tick()
  await settle()
}

test("held while waiting; after a failed update they are typed once and the error shows", async () => {
  const a = await start()
  const post = (url: string, headers: Record<string, string> = {}) => a.inject({ method: "POST", url, headers: { ...COOKIE, ...headers } })
  const send = (text: string) => a.inject({ method: "POST", url: "/api/messages", headers: COOKIE, payload: { paneId: "w1:p1", text } })
  const view = async () => (await a.inject({ method: "GET", url: "/api/state", headers: COOKIE })).json().update

  expect(await view()).toMatchObject({ buildId: "abc-1", available: true, phase: "idle", held: 0 })
  expect((await post("/api/update", { [LEAD_HEADER]: "1" })).statusCode).toBe(403)
  expect((await post("/api/update")).json()).toMatchObject({ phase: "waiting" })

  expect((await send("after the update")).statusCode).toBe(200)
  expect(engine.prompts).toEqual([])
  expect(store.all().at(-1)).toMatchObject({ kind: "prompt", text: "after the update", queued: true })
  expect(await view()).toMatchObject({ phase: "waiting", held: 1 })

  // A failed save refuses the prompt: nothing is lost without a word.
  saveFails = true
  expect((await send("not saved")).json()).toEqual({ error: "hold_failed" })
  saveFails = false

  // beta still works: nothing runs yet.
  await poll()
  expect(engine.prompts).toEqual([])

  applyResult = { ok: false, error: "pnpm build failed" }
  engine.snap = withStatus(sampleSnapshot(), "w1:p2", "idle")
  await poll()
  expect(await view()).toMatchObject({ phase: "failed", error: "pnpm build failed" })
  expect(restarts).toBe(0)
  await poll()
  await poll()
  expect(engine.prompts.filter(([, text]) => text.startsWith("after the update"))).toHaveLength(1)
  expect(held.count()).toBe(0)
})

test("auto update restarts once every agent is idle", async () => {
  await start(true)
  await poll()
  expect(restarts).toBe(0)
  engine.snap = withStatus(sampleSnapshot(), "w1:p2", "idle")
  await poll()
  expect(restarts).toBe(1)
})

test("without update wiring the state has no update and prompts go straight through", async () => {
  const a = buildApp({ engine, spaceHomes: await openSpaceHomes(dir), profile: await openProfile(dir, { readGitConfig: async () => "", userName: () => "ada" }), store, poller, sessionKey: KEY, hookToken: "hook-token", webRoot: null })
  app = a
  await a.ready()
  expect((await a.inject({ method: "GET", url: "/api/state", headers: COOKIE })).json().update).toBeUndefined()
  expect((await a.inject({ method: "POST", url: "/api/update", headers: COOKIE })).statusCode).toBe(404)
})

test("got6 restart: hook token only; the caller's own turn is not waited for, messages are held meanwhile", async () => {
  const a = await start()
  const restart = (body: object, token = "hook-token") => a.inject({ method: "POST", url: "/api/restart-request", headers: { "x-hook-token": token }, payload: body })
  expect((await a.inject({ method: "POST", url: "/api/restart-request", headers: COOKIE, payload: {} })).statusCode).toBe(403)
  expect((await restart({}, "wrong")).statusCode).toBe(403)
  // beta works, and it is the one asking.
  const asked = restart({ except: "w1:p2" })
  await settle()
  expect((await a.inject({ method: "POST", url: "/api/messages", headers: COOKIE, payload: { paneId: "w1:p1", text: "wait for me" } })).statusCode).toBe(200)
  expect(engine.prompts).toEqual([])
  expect(held.count()).toBe(1)
  await poll()
  const answer = await asked
  expect([answer.statusCode, answer.json()]).toEqual([200, { ok: true, forced: false }])
  await new Promise((resolve) => setTimeout(resolve, 350))
  expect(restarts).toBe(1)
})

test("got6 restart: after the wait nothing restarts and the busy agents are named; --force restarts anyway", async () => {
  const a = await start(false, 30)
  const restart = (body: object) => a.inject({ method: "POST", url: "/api/restart-request", headers: { "x-hook-token": "hook-token" }, payload: body })
  const asked = restart({})
  await poll()
  await new Promise((resolve) => setTimeout(resolve, 40))
  await poll()
  const answer = await asked
  expect([answer.statusCode, answer.json()]).toEqual([409, { ok: false, error: "busy", busy: ["beta"] }])
  expect((await restart({ force: true })).json()).toEqual({ ok: true, forced: true })
  await new Promise((resolve) => setTimeout(resolve, 350))
  expect(restarts).toBe(1)
})
