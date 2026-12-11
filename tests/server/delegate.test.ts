import { mkdtemp, rm } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import type { FastifyInstance } from "fastify"
import { afterEach, beforeEach, expect, test } from "vitest"
import { createMemoryAgentSettings, type AgentSettings } from "../../src/server/engine/agentSettings.js"
import { buildApp } from "../../src/server/http/app.js"
import { createPoller } from "../../src/server/engine/poller.js"
import { openProfile } from "../../src/server/settings/profile.js"
import { openSpaceHomes } from "../../src/server/spaces/spaceHomes.js"
import { openStore, type Store } from "../../src/server/messages/store.js"
import { DELEGATE_INSTRUCTION, REPLY_INSTRUCTION } from "../../src/shared/types.js"
import { createMemoryEngineEvents, type EngineEvents } from "../../src/server/engine/engineEvents.js"
import { createSubagentTracker, type SubagentTracker } from "../../src/server/engine/subagents.js"
import { sessionHeaders } from "./session.js"
import { fakeEngine, pushReply, type FakeEngine } from "./fakes.js"

const KEY = "session-key-123"
const TOKEN = "hook-token-456"
const COOKIE = sessionHeaders(KEY)
const HOOK = { "x-hook-token": TOKEN }
const BOTH = `${REPLY_INSTRUCTION}\n\n${DELEGATE_INSTRUCTION}`

let dir: string
let store: Store
let engine: FakeEngine
let app: FastifyInstance
let settings: AgentSettings
let events: EngineEvents
let subagents: SubagentTracker

beforeEach(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), "got6-delegate-"))
  store = await openStore(dir)
  engine = fakeEngine()
  events = createMemoryEngineEvents()
  subagents = createSubagentTracker()
  const poller = createPoller(engine, store)
  await poller.tick()
  settings = createMemoryAgentSettings()
  const profile = await openProfile(dir, { readGitConfig: async () => "", userName: () => "ada" })
  app = buildApp({
    engine,
    store,
    poller,
    spaceHomes: await openSpaceHomes(dir),
    profile,
    sessionKey: KEY,
    hookToken: TOKEN,
    webRoot: null,
    agentSettings: settings,
    replies: { events },
    subagents,
  })
})
afterEach(async () => {
  await app.close()
  await rm(dir, { recursive: true, force: true })
})

function putDelegate(paneId: string, payload: unknown, headers: Record<string, string> = COOKIE) {
  return app.inject({ method: "PUT", url: `/api/agents/${paneId}/delegate`, headers: { ...headers, "content-type": "application/json" }, payload: JSON.stringify(payload) })
}

function postMessage(paneId: string, text: string) {
  return app.inject({ method: "POST", url: "/api/messages", headers: COOKIE, payload: { paneId, text } })
}

function lastTyped(): string {
  return engine.prompts[engine.prompts.length - 1][1]
}

async function agentInState(paneId: string): Promise<Record<string, unknown>> {
  const state = (await app.inject({ method: "GET", url: "/api/state", headers: COOKIE })).json()
  return state.agents.find((agent: { paneId: string }) => agent.paneId === paneId)
}

test("delegate is off by default and the route turns it on and off", async () => {
  expect(await agentInState("w1:p1")).toMatchObject({ delegate: false })
  const on = await putDelegate("w1:p1", { on: true })
  expect(on.statusCode).toBe(204)
  expect(on.body).toBe("")
  expect(await agentInState("w1:p1")).toMatchObject({ delegate: true })
  expect(await agentInState("w1:p2")).toMatchObject({ delegate: false })
  expect((await putDelegate("w1:p1", { on: false })).statusCode).toBe(204)
  expect(await agentInState("w1:p1")).toMatchObject({ delegate: false })
})

test("the delegate route checks the body, the pane and the agent type", async () => {
  for (const body of [{}, { on: "yes" }, { on: 1 }, null, []]) {
    const res = await putDelegate("w1:p1", body)
    expect(res.statusCode).toBe(400)
    expect(res.json()).toEqual({ error: "invalid_body" })
  }
  const missing = await putDelegate("w9:p9", { on: true })
  expect(missing.statusCode).toBe(404)
  expect(missing.json()).toEqual({ error: "not_found" })
  const unsupported = await putDelegate("w1:p3", { on: true })
  expect(unsupported.statusCode).toBe(422)
  expect(unsupported.json()).toEqual({ error: "unsupported_agent" })
  expect(settings.delegate({ paneId: "w1:p3", name: "gamma" })).toBe(false)
})

test("the delegate route needs the session cookie and a local Host", async () => {
  expect((await putDelegate("w1:p1", { on: true }, {})).statusCode).toBe(403)
  expect((await putDelegate("w1:p1", { on: true }, { ...COOKIE, host: "evil.example" })).statusCode).toBe(403)
  expect((await putDelegate("w1:p1", { on: true }, HOOK)).statusCode).toBe(403)
  expect(settings.delegate({ paneId: "w1:p1", name: "alpha" })).toBe(false)
})

function putAvatar(paneId: string, payload: unknown, headers: Record<string, string> = COOKIE) {
  return app.inject({ method: "PUT", url: `/api/agents/${paneId}/avatar`, headers: { ...headers, "content-type": "application/json" }, payload: JSON.stringify(payload) })
}

test("the avatar route stores a known choice for any agent type and null resets it", async () => {
  expect(await agentInState("w1:p1")).toMatchObject({ avatar: null })
  expect((await putAvatar("w1:p1", { avatar: "owl", expectName: "Alpha" })).statusCode).toBe(204)
  expect(await agentInState("w1:p1")).toMatchObject({ avatar: "owl" })
  expect((await putAvatar("w1:p3", { avatar: "initials", expectName: "gamma" })).statusCode).toBe(204)
  expect(await agentInState("w1:p3")).toMatchObject({ avatar: "initials" })
  expect((await putAvatar("w1:p1", { avatar: null, expectName: "alpha" })).statusCode).toBe(204)
  expect(await agentInState("w1:p1")).toMatchObject({ avatar: null })
})

test("the avatar route refuses unknown ids, a missing name, another agent and a missing pane", async () => {
  for (const body of [{ avatar: "dragon", expectName: "alpha" }, { avatar: 3, expectName: "alpha" }, { expectName: "alpha" }, { avatar: "owl" }, null, []]) {
    const res = await putAvatar("w1:p1", body)
    expect(res.statusCode).toBe(400)
    expect(res.json()).toEqual({ error: "invalid_body" })
  }
  expect((await putAvatar("w1:p1", { avatar: "owl", expectName: "beta" })).json()).toEqual({ error: "changed" })
  expect((await putAvatar("w9:p9", { avatar: "owl", expectName: "alpha" })).statusCode).toBe(404)
  expect(settings.avatar({ paneId: "w1:p1", name: "alpha" })).toBeNull()
})

test("the avatar route needs the session cookie and a local Host", async () => {
  expect((await putAvatar("w1:p1", { avatar: "owl", expectName: "alpha" }, {})).statusCode).toBe(403)
  expect((await putAvatar("w1:p1", { avatar: "owl", expectName: "alpha" }, { ...COOKIE, host: "evil.example" })).statusCode).toBe(403)
  expect((await putAvatar("w1:p1", { avatar: "owl", expectName: "alpha" }, HOOK)).statusCode).toBe(403)
  expect(settings.avatar({ paneId: "w1:p1", name: "alpha" })).toBeNull()
})

test("inline, the delegate instruction follows the reply instruction only when on", async () => {
  await postMessage("w1:p1", "fix the tests")
  expect(lastTyped()).toBe(`fix the tests\n\n${REPLY_INSTRUCTION}`)
  await settings.setDelegate({ paneId: "w1:p1", name: "alpha" }, true)
  await postMessage("w1:p1", "fix the docs too")
  expect(lastTyped()).toBe(`fix the docs too\n\n${BOTH}`)
  await postMessage("w1:p2", "fix the build")
  expect(lastTyped()).toBe(`fix the build\n\n${REPLY_INSTRUCTION}`)
  expect(store.all().map((message) => (message.kind === "prompt" ? message.text : ""))).toEqual(["fix the tests", "fix the docs too", "fix the build"])
})

test("every message carries both instructions in order, long or short, every time", async () => {
  await settings.setDelegate({ paneId: "w1:p1", name: "alpha" }, true)
  for (const text of ["fix the tests", "now the docs please", "ok"]) {
    await postMessage("w1:p1", text)
    expect(lastTyped()).toBe(`${text}\n\n${BOTH}`)
  }
  await settings.setDelegate({ paneId: "w1:p1", name: "alpha" }, false)
  await postMessage("w1:p1", "and the changelog")
  expect(lastTyped()).toBe(`and the changelog\n\n${REPLY_INSTRUCTION}`)
})

test("the 👍 go-ahead carries the delegate instruction when on", async () => {
  await settings.setDelegate({ paneId: "w1:p1", name: "alpha" }, true)
  const reply = await store.add({ kind: "reply", workspaceId: "w1", paneId: "w1:p1", agentName: "alpha", agentType: "claude", text: "Merge it?", transcriptPath: "" })
  const res = await app.inject({ method: "POST", url: `/api/messages/${reply.id}/reactions`, headers: COOKIE, payload: { emoji: "👍" } })
  expect(res.statusCode).toBe(200)
  expect(engine.prompts).toEqual([["w1:p1", `Yes, go ahead.\n\n${BOTH}`]])
})

function postStop(text: string) {
  return pushReply(events, "w1:p1", text, "s-1")
}

function postSubagent(event: "start" | "stop", agentId = "a-1") {
  if (event === "start") subagents.started("w1:p1", "s-1", agentId, "Explore", Date.now())
  else subagents.stopped("w1:p1", agentId)
}

test("a reply stored while helpers run is interim; one without running helpers is not", async () => {
  await store.setManaged("w1:p1")
  await postStop("Plain answer.")
  expect(store.all()[0]).not.toHaveProperty("interim")
  postSubagent("start")
  await postStop("Started two helpers, back soon.")
  expect(store.all()[1]).toMatchObject({ kind: "reply", interim: true })
  postSubagent("stop")
  await postStop("All done.")
  expect(store.all()[2]).not.toHaveProperty("interim")
})

test("a long reply with helpers running is kept and nothing is sent back", async () => {
  await store.setManaged("w1:p1")
  postSubagent("start")
  const long = Array.from({ length: 9 }, (_, i) => `line ${i}`).join("\n")
  await postStop(long)
  expect(store.all()).toHaveLength(1)
  expect(engine.prompts).toEqual([])
})

test("renaming an agent in the app keeps its delegate switch", async () => {
  await settings.setDelegate({ paneId: "w1:p1", name: "alpha" }, true)
  const res = await app.inject({ method: "PATCH", url: "/api/agents/w1:p1", headers: COOKIE, payload: { name: "fixer" } })
  expect(res.statusCode).toBe(204)
  expect(await agentInState("w1:p1")).toMatchObject({ name: "fixer", delegate: true })
})

test("the delegate route decides on a fresh snapshot", async () => {
  engine.snap = { spaces: [{ id: "w1", label: "alpha" }], agents: (engine.snap?.agents ?? []).map((agent) => (agent.paneId === "w1:p1" ? { ...agent, name: "renamed" } : agent)) }
  expect((await putDelegate("w1:p1", { on: true })).statusCode).toBe(204)
  expect(settings.delegate({ paneId: "w1:p1", name: "renamed" })).toBe(true)
  engine.snap = { spaces: [{ id: "w1", label: "alpha" }], agents: (engine.snap?.agents ?? []).filter((agent) => agent.paneId !== "w1:p2") }
  expect((await putDelegate("w1:p2", { on: true })).statusCode).toBe(404)
  engine.snap = null
  const down = await putDelegate("w1:p1", { on: false })
  expect(down.statusCode).toBe(502)
  expect(down.json()).toEqual({ error: "engine_failed" })
  expect(settings.delegate({ paneId: "w1:p1", name: "renamed" })).toBe(true)
})

test("ending an agent from the app clears its settings, and closing a space clears its agents'", async () => {
  await settings.setDelegate({ paneId: "w1:p1", name: "alpha" }, true)
  await settings.setDelegate({ paneId: "w1:p2", name: "beta" }, true)
  expect((await app.inject({ method: "DELETE", url: "/api/agents/w1:p1", headers: COOKIE })).statusCode).toBe(204)
  expect(settings.delegate({ paneId: "w1:p1", name: "alpha" })).toBe(false)
  expect(settings.delegate({ paneId: "w1:p2", name: "beta" })).toBe(true)
  const close = await app.inject({ method: "DELETE", url: "/api/spaces/w1", headers: COOKIE, payload: { confirmName: "alpha" } })
  expect(close.statusCode).toBe(204)
  expect(settings.delegate({ paneId: "w1:p2", name: "beta" })).toBe(false)
})
