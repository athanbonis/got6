import { mkdtemp, rm } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import type { FastifyInstance } from "fastify"
import { afterEach, beforeEach, expect, test } from "vitest"
import { createMemoryAgentSettings, type AgentSettings } from "../../src/server/engine/agentSettings.js"
import { buildApp } from "../../src/server/http/app.js"
import { shownModel } from "../../src/server/http/appState.js"
import type { EngineSnapshot } from "../../src/server/engine/engine.js"
import { createPoller } from "../../src/server/engine/poller.js"
import { openProfile } from "../../src/server/settings/profile.js"
import { openSpaceHomes } from "../../src/server/spaces/spaceHomes.js"
import { openStore, type Store } from "../../src/server/messages/store.js"
import { createSubagentTracker, type SubagentTracker } from "../../src/server/engine/subagents.js"
import { createUsageTracker, type UsageTracker } from "../../src/server/usage/usage.js"
import { sessionHeaders } from "./session.js"
import { fakeEngine, sampleSnapshot, withStatus, type FakeEngine } from "./fakes.js"

const KEY = "session-key-123"
const COOKIE = sessionHeaders(KEY)
const ALPHA = { paneId: "w1:p1", name: "alpha" }
const ASK = { model: "claude-sonnet-5-5", expectName: "alpha" }
const SWITCHED = "alpha switches to Sonnet 5.5 from its next message."

let dir: string
let store: Store
let engine: FakeEngine
let app: FastifyInstance
let settings: AgentSettings
let usage: UsageTracker
let subagents: SubagentTracker

async function setup(snap: EngineSnapshot = sampleSnapshot()): Promise<void> {
  engine = fakeEngine(snap)
  const poller = createPoller(engine, store)
  await poller.tick()
  settings = createMemoryAgentSettings()
  usage = createUsageTracker()
  subagents = createSubagentTracker()
  const profile = await openProfile(dir, { readGitConfig: async () => "", userName: () => "ada" })
  app = buildApp({ engine, store, poller, spaceHomes: await openSpaceHomes(dir), profile, sessionKey: KEY, hookToken: "t", webRoot: null, agentSettings: settings, usage, subagents })
}

beforeEach(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), "got6-switch-"))
  store = await openStore(dir)
  await setup()
})
afterEach(async () => {
  await app.close()
  await rm(dir, { recursive: true, force: true })
})

function putModel(paneId: string, payload: unknown, headers: Record<string, string> = COOKIE) {
  return app.inject({ method: "PUT", url: `/api/agents/${encodeURIComponent(paneId)}/model`, headers: { ...headers, "content-type": "application/json" }, payload: JSON.stringify(payload) })
}

function postMessage(paneId: string, text: string) {
  return app.inject({ method: "POST", url: "/api/messages", headers: COOKIE, payload: { paneId, text } })
}

async function alphaInState(): Promise<{ model: string | null }> {
  const state = (await app.inject({ method: "GET", url: "/api/state", headers: COOKIE })).json()
  return state.agents.find((agent: { paneId: string }) => agent.paneId === "w1:p1")
}

test("the route needs the session cookie and a local Host", async () => {
  expect((await putModel("w1:p1", ASK, {})).statusCode).toBe(403)
  expect((await putModel("w1:p1", ASK, { ...COOKIE, host: "evil.example" })).statusCode).toBe(403)
  expect(engine.stops).toEqual([])
  expect(settings.model(ALPHA)).toBeNull()
})

test("an idle agent: the model is saved, its process ends so the next message resumes with it, and a note says so; nothing is typed", async () => {
  const res = await putModel("w1:p1", ASK)
  expect(res.statusCode).toBe(204)
  expect(settings.model(ALPHA)).toBe("claude-sonnet-5-5")
  expect(engine.stops).toEqual(["w1:p1"])
  expect(engine.prompts).toEqual([])
  expect(store.all()).toEqual([])
  expect(store.notes().map((note) => note.text)).toEqual([SWITCHED])
  expect((await alphaInState()).model).toBe("Sonnet 5.5")
})

test("an agent with no process (status unknown) can switch too", async () => {
  await app.close()
  await setup(withStatus(sampleSnapshot(), "w1:p1", "unknown"))
  expect((await putModel("w1:p1", ASK)).statusCode).toBe(204)
  expect(settings.model(ALPHA)).toBe("claude-sonnet-5-5")
})

test("the same model again changes nothing", async () => {
  await settings.setModel(ALPHA, "claude-sonnet-5-5")
  expect((await putModel("w1:p1", ASK)).statusCode).toBe(204)
  expect(engine.stops).toEqual([])
  expect(store.notes()).toEqual([])
})

test("an agent saved with an old alias counts as on the model that replaced it", async () => {
  await settings.setModel(ALPHA, "sonnet")
  expect((await putModel("w1:p1", ASK)).statusCode).toBe(204)
  expect(engine.stops).toEqual([])
  expect(store.notes()).toEqual([])
})

test("while a turn runs the switch is refused and nothing is saved or stopped", async () => {
  for (const status of ["working", "blocked"] as const) {
    await app.close()
    await setup(withStatus(sampleSnapshot(), "w1:p1", status))
    const res = await putModel("w1:p1", ASK)
    expect([res.statusCode, res.json()]).toEqual([409, { error: "agent_busy" }])
    expect(settings.model(ALPHA)).toBeNull()
    expect(engine.stops).toEqual([])
  }
})

test("running helpers count as busy too", async () => {
  subagents.started("w1:p1", "s-1", "a-1", "Explore", Date.now())
  expect((await putModel("w1:p1", ASK)).statusCode).toBe(409)
  expect(engine.stops).toEqual([])
})

test("route statuses: unknown pane, changed name, unsupported type, bad model, bad body", async () => {
  expect((await putModel("w9:p9", { model: "sonnet", expectName: "x" })).statusCode).toBe(404)
  expect((await putModel("w1:p1", { model: "sonnet", expectName: "beta" })).json()).toEqual({ error: "changed" })
  expect((await putModel("w1:p3", { model: "sonnet", expectName: "gamma" })).statusCode).toBe(422)
  expect((await putModel("w1:p1", { model: "gpt-9", expectName: "alpha" })).statusCode).toBe(400)
  expect((await putModel("w1:p1", { model: "sonnet" })).statusCode).toBe(400)
  expect(engine.stops).toEqual([])
  expect(settings.model(ALPHA)).toBeNull()
})

test("no fresh snapshot is 502 and changes nothing", async () => {
  engine.snap = null
  expect((await putModel("w1:p1", ASK)).statusCode).toBe(502)
  expect(settings.model(ALPHA)).toBeNull()
})

test("while the switch is applied a message to that agent is refused, never typed into the old process", async () => {
  let release = (): void => undefined
  engine.stopGate = new Promise((resolve) => {
    release = resolve
  })
  const switching = putModel("w1:p1", ASK)
  await new Promise((resolve) => setTimeout(resolve, 20))
  const sent = await postMessage("w1:p1", "fix the tests")
  expect([sent.statusCode, sent.json()]).toEqual([409, { error: "switch_pending" }])
  expect(engine.prompts).toEqual([])
  release()
  expect((await switching).statusCode).toBe(204)
  expect((await postMessage("w1:p1", "fix the tests")).statusCode).toBe(200)
  expect(engine.prompts).toHaveLength(1)
})

test("the shown model: the report wins unless the owner chose another model since", () => {
  expect(shownModel("claude", null, null)).toBeNull()
  expect(shownModel("claude", "sonnet", null)).toBe("Sonnet 5.5")
  expect(shownModel("claude", null, "claude-opus-5-5")).toBe("Opus 5.5")
  expect(shownModel("claude", "opus", "claude-opus-5-5")).toBe("Opus 5.5")
  expect(shownModel("claude", "sonnet", "claude-opus-5-5")).toBe("Sonnet 5.5")
})

test("notes are in state on their own, never among messages", async () => {
  await putModel("w1:p1", ASK)
  const state = (await app.inject({ method: "GET", url: "/api/state", headers: COOKIE })).json()
  expect(state.messages).toEqual([])
  expect(state.notes.map((note: { text: string }) => note.text)).toEqual([SWITCHED])
  expect(state.switchNotes).toBeUndefined()
})
