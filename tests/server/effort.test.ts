import { readFile, rm } from "node:fs/promises"
import path from "node:path"
import type { FastifyInstance } from "fastify"
import { afterEach, beforeEach, expect, test } from "vitest"
import { effortLists, effortOption, savedRunArgs } from "../../src/server/engine/adapters.js"
import { createMemoryAgentSettings, openAgentSettings, type AgentSettings } from "../../src/server/engine/agentSettings.js"
import { buildApp } from "../../src/server/http/app.js"
import type { EngineSnapshot } from "../../src/server/engine/engine.js"
import { createPoller } from "../../src/server/engine/poller.js"
import { oldProviders } from "./oldProviders.js"
import { openProvidersStore } from "../../src/server/settings/providersStore.js"
import { openProfile } from "../../src/server/settings/profile.js"
import { openSpaceHomes } from "../../src/server/spaces/spaceHomes.js"
import { openStore, type Store } from "../../src/server/messages/store.js"
import { sessionHeaders } from "./session.js"
import { fakeEngine, sampleSnapshot, withStatus, type FakeEngine } from "./fakes.js"
import { tempDir } from "./tempDir.js"

const KEY = "session-key-123"
const COOKIE = sessionHeaders(KEY)
const ALPHA = { paneId: "w1:p1", name: "alpha" }

let dir: string
let store: Store
let engine: FakeEngine
let app: FastifyInstance
let settings: AgentSettings

async function setup(snap: EngineSnapshot = sampleSnapshot()): Promise<void> {
  engine = fakeEngine(snap)
  const poller = createPoller(engine, store)
  await poller.tick()
  settings = createMemoryAgentSettings()
  const profile = await openProfile(dir, { readGitConfig: async () => "", userName: () => "ada" })
  app = buildApp({ engine, store, poller, spaceHomes: await openSpaceHomes(dir), profile, sessionKey: KEY, hookToken: "t", webRoot: null, agentSettings: settings })
}

beforeEach(async () => {
  dir = await tempDir("got6-effort-")
  store = await openStore(dir)
  await setup()
})
afterEach(async () => {
  await app.close()
  await rm(dir, { recursive: true, force: true })
})

function put(payload: unknown) {
  return app.inject({ method: "PUT", url: "/api/agents/w1%3Ap1/model", headers: { ...COOKIE, "content-type": "application/json" }, payload: JSON.stringify(payload) })
}

function startAgent(payload: Record<string, unknown>) {
  return app.inject({ method: "POST", url: "/api/spaces/w1/agents", headers: COOKIE, payload: { name: "fresh", kind: "claude", cwd: dir, ...payload } })
}

async function alphaInState(): Promise<{ effort?: string | null }> {
  const state = (await app.inject({ method: "GET", url: "/api/state", headers: COOKIE })).json()
  return state.agents.find((agent: { paneId: string }) => agent.paneId === "w1:p1")
}

test("Claude, Antigravity and Codex offer their documented effort levels; other kinds none", () => {
  const levels = ["low", "medium", "high", "xhigh", "max"].map((id) => ({ id, label: id }))
  expect(effortLists()).toEqual({ claude: levels, antigravity: levels, codex: levels })
  expect(effortOption("claude", "high")).toEqual({ id: "high", label: "high" })
  expect(effortOption("claude", "--max")).toBeNull()
  expect(effortOption("gemini", "high")).toBeNull()
})

test("the saved model and effort become the kind's own arguments", () => {
  expect(savedRunArgs("claude", null, null)).toEqual([])
  expect(savedRunArgs("claude", "opus", "high")).toEqual(["--model", "claude-opus-5-5", "--effort", "high"])
  expect(savedRunArgs("claude", null, "max")).toEqual(["--effort", "max"])
  expect(savedRunArgs("claude", null, "turbo")).toEqual([])
  expect(savedRunArgs("gemini", "opus", "high")).toEqual([])
})

test("state lists the effort levels, and an agent shows none until one is set", async () => {
  const state = (await app.inject({ method: "GET", url: "/api/state", headers: COOKIE })).json()
  expect(state.efforts.claude.map((option: { id: string }) => option.id)).toEqual(["low", "medium", "high", "xhigh", "max"])
  expect((await alphaInState()).effort).toBeNull()
})

test("starting with an effort passes it after the model and remembers it", async () => {
  expect((await startAgent({ model: "claude-opus-5-5", effort: "high" })).statusCode).toBe(201)
  expect(engine.starts).toEqual([["fresh", "claude", "w1:p9", ["--model", "claude-opus-5-5", "--effort", "high"]]])
  expect(settings.effort({ paneId: "w1:p9", name: "fresh" })).toBe("high")
  expect(settings.model({ paneId: "w1:p9", name: "fresh" })).toBe("claude-opus-5-5")
})

test("starting with no effort, or null, passes none; an unknown one is 400 and starts nothing", async () => {
  expect((await startAgent({ effort: null })).statusCode).toBe(201)
  expect(engine.starts).toEqual([["fresh", "claude", "w1:p9"]])
  for (const effort of ["turbo", "", 3, "--dangerously-skip-permissions"]) {
    const res = await startAgent({ name: "other", effort })
    expect([res.statusCode, res.json()]).toEqual([400, { error: "bad_effort" }])
  }
  expect(engine.starts).toHaveLength(1)
})

test("an idle agent: the effort is saved, its process ends, a note says so and state shows it", async () => {
  expect((await put({ effort: "xhigh", expectName: "alpha" })).statusCode).toBe(204)
  expect(settings.effort(ALPHA)).toBe("xhigh")
  expect(settings.model(ALPHA)).toBeNull()
  expect(engine.stops).toEqual(["w1:p1"])
  expect(engine.prompts).toEqual([])
  expect(store.notes().map((note) => note.text)).toEqual(["alpha switches to xhigh effort from its next message."])
  expect((await alphaInState()).effort).toBe("xhigh")
})

test("null goes back to the agent's default effort", async () => {
  await settings.setEffort(ALPHA, "high")
  expect((await put({ effort: null, expectName: "alpha" })).statusCode).toBe(204)
  expect(settings.effort(ALPHA)).toBeNull()
  expect(store.notes().map((note) => note.text)).toEqual(["alpha switches to default effort from its next message."])
})

test("model and effort switch together with one stop and one note; the same values change nothing", async () => {
  expect((await put({ model: "claude-sonnet-5-5", effort: "low", expectName: "alpha" })).statusCode).toBe(204)
  expect([settings.model(ALPHA), settings.effort(ALPHA)]).toEqual(["claude-sonnet-5-5", "low"])
  expect(engine.stops).toEqual(["w1:p1"])
  expect(store.notes().map((note) => note.text)).toEqual(["alpha switches to Sonnet 5.5 and low effort from its next message."])
  expect((await put({ model: "claude-sonnet-5-5", effort: "low", expectName: "alpha" })).statusCode).toBe(204)
  expect(engine.stops).toEqual(["w1:p1"])
})

test("a bad effort, or nothing to switch, is 400; busy is 409; nothing is saved", async () => {
  const bad = await put({ effort: "turbo", expectName: "alpha" })
  expect([bad.statusCode, bad.json(), settings.effort(ALPHA)]).toEqual([400, { error: "bad_effort" }, null])
  expect((await put({ expectName: "alpha" })).statusCode).toBe(400)
  await app.close()
  await setup(withStatus(sampleSnapshot(), "w1:p1", "working"))
  const res = await put({ effort: "high", expectName: "alpha" })
  expect([res.statusCode, res.json()]).toEqual([409, { error: "agent_busy" }])
  expect(settings.effort(ALPHA)).toBeNull()
  expect(engine.stops).toEqual([])
})

test("an effort survives a reopen and a rename; a new agent in the pane starts without it", async () => {
  const saved = await openAgentSettings(dir)
  await saved.started(ALPHA, null, false, "max")
  expect((await openAgentSettings(dir)).effort(ALPHA)).toBe("max")
  await saved.renamed({ paneId: "w1:p1", name: "fixer" }, "alpha")
  expect(saved.effort({ paneId: "w1:p1", name: "fixer" })).toBe("max")
  await saved.setEffort({ paneId: "w1:p1", name: "fixer" }, null)
  expect(JSON.parse(await readFile(path.join(dir, "agents.json"), "utf8"))).toEqual([])
  await saved.setEffort({ paneId: "w1:p1", name: "fixer" }, "low")
  await saved.started({ paneId: "w1:p1", name: "beta" }, null, false)
  expect(saved.effort({ paneId: "w1:p1", name: "beta" })).toBeNull()
})

// A first start follows the same rule as a resume: on a provider a plain Claude id is left out, the effort and an alias stay.
async function onProvider(id: "openrouter" | "custom", config: Record<string, string>): Promise<ReturnType<typeof openProvidersStore>> {
  await app.close()
  const providers = openProvidersStore({ dir: oldProviders(dir), env: () => ({ P_KEY: "sk-test-0123456789abcdef" }) })
  await providers.setConfig(id, { enabled: true, keyEnv: "P_KEY", ...config })
  await providers.setSpace({ id: "w1", label: "alpha" }, id)
  engine = fakeEngine(sampleSnapshot())
  const poller = createPoller(engine, store)
  await poller.tick()
  const profile = await openProfile(dir, { readGitConfig: async () => "", userName: () => "ada" })
  app = buildApp({ engine, store, poller, spaceHomes: await openSpaceHomes(dir), profile, sessionKey: KEY, hookToken: "t", webRoot: null, agentSettings: settings, providers })
  return providers
}

test("a first start on OpenRouter drops a plain Claude id and keeps the effort", async () => {
  const providers = await onProvider("openrouter", {})
  expect((await startAgent({ model: "claude-opus-5-5", effort: "high" })).statusCode).toBe(201)
  expect(engine.starts.at(-1)?.[3]).toEqual(["--effort", "high"])
  await providers.settled()
})

test("a first start on a custom address keeps the picked id with no model set, and drops it when one is set", async () => {
  const without = await onProvider("custom", { baseUrl: "https://gw.example.com" })
  expect((await startAgent({ model: "claude-opus-5-5" })).statusCode).toBe(201)
  expect(engine.starts.at(-1)?.[3]).toEqual(["--model", "claude-opus-5-5"])
  await without.settled()
  const withModel = await onProvider("custom", { baseUrl: "https://gw.example.com", model: "my-model" })
  expect((await startAgent({ model: "claude-opus-5-5", effort: "low" })).statusCode).toBe(201)
  expect(engine.starts.at(-1)?.[3]).toEqual(["--effort", "low"])
  await withModel.settled()
})
