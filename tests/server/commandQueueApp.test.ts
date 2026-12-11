import { mkdtemp, rm } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import type { FastifyInstance } from "fastify"
import { afterEach, beforeEach, expect, test } from "vitest"
import { buildApp } from "../../src/server/http/app.js"
import { createPoller } from "../../src/server/engine/poller.js"
import { createSettingsService } from "../../src/server/settings/settingsService.js"
import { createMemorySettingsStore } from "../../src/server/settings/settingsStore.js"
import { openProfile } from "../../src/server/settings/profile.js"
import { openSpaceHomes } from "../../src/server/spaces/spaceHomes.js"
import { openStore } from "../../src/server/messages/store.js"
import { fakeEngine, sampleSnapshot } from "./fakes.js"
import { sessionHeaders } from "./session.js"

const KEY = "session-key-123"
const COOKIE = sessionHeaders(KEY)
const HOOK = { "x-hook-token": "hook-token-456" }

let dir: string
let app: FastifyInstance | null = null
beforeEach(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), "got6-queue-app-"))
})
afterEach(async () => {
  await app?.close()
  app = null
  await rm(dir, { recursive: true, force: true })
})

async function wired(on: boolean) {
  const snapshot = sampleSnapshot()
  for (const agent of snapshot.agents) if (agent.paneId !== "w1:p3") agent.status = "working"
  const engine = fakeEngine(snapshot)
  const poller = createPoller(engine, await openStore(dir))
  const settings = createSettingsService({ store: createMemorySettingsStore(), sources: () => ({ user: {}, policy: {} }) })
  await settings.change("commandQueue", on)
  await settings.change("commandQueueSlots", 1)
  const spaceHomes = await openSpaceHomes(dir)
  const profile = await openProfile(dir, { readGitConfig: async () => "[user]\n  name = Ada Lovelace\n", userName: () => "ada" })
  app = buildApp({ engine, store: await openStore(dir), poller, spaceHomes, profile, sessionKey: KEY, hookToken: "hook-token-456", webRoot: null, got6Settings: settings })
  await poller.tick()
  return { app, engine, poller }
}

const acquire = (paneId: string, callId: string, command = "pnpm test") => ({ method: "POST" as const, url: "/api/hook/queue", headers: HOOK, payload: { event: "acquire", paneId, callId, command, shell: "bash" } })
const pause = () => new Promise((resolve) => setTimeout(resolve, 30))

async function queuedOf(server: FastifyInstance, name: string) {
  const state = (await server.inject({ method: "GET", url: "/api/state", headers: COOKIE })).json()
  return state.agents.find((agent: { name: string }) => agent.name === name)?.queued
}

test("with the switch off, nothing waits", async () => {
  const { app: server } = await wired(false)
  expect((await server.inject(acquire("w1:p1", "1"))).statusCode).toBe(204)
  expect((await server.inject(acquire("w1:p2", "1"))).statusCode).toBe(204)
})

test("with the switch on, the agent waiting for a slot shows queued with who it waits for; the owner can cancel it", async () => {
  const { app: server } = await wired(true)
  expect((await server.inject(acquire("w1:p2", "1"))).statusCode).toBe(204)
  const waiting = server.inject(acquire("w1:p1", "1", "cd web && pnpm build"))
  await pause()
  const queued = await queuedOf(server, "alpha")
  expect(queued).toMatchObject({ command: "pnpm build", waitingFor: ["beta"], busy: 1, slots: 1 })
  expect(await queuedOf(server, "beta")).toBeUndefined()
  const cancel = await server.inject({ method: "POST", url: "/api/agents/w1:p1/queue/cancel", headers: COOKIE })
  expect(cancel.json()).toEqual({ cancelled: true })
  expect(JSON.parse((await waiting).body).deny).toContain("Got6 queue")
  expect(await queuedOf(server, "alpha")).toBeUndefined()
})

test("an agent that stops working frees its slot on the next poll", async () => {
  const { app: server, engine, poller } = await wired(true)
  await server.inject(acquire("w1:p2", "1"))
  const waiting = server.inject(acquire("w1:p1", "1"))
  await pause()
  expect(await queuedOf(server, "alpha")).toBeDefined()
  const snapshot = engine.snap
  const beta = snapshot?.agents.find((agent) => agent.paneId === "w1:p2")
  if (beta) beta.status = "idle"
  await poller.tick()
  expect((await waiting).statusCode).toBe(204)
})
