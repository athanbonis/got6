import { rm } from "node:fs/promises"
import type { FastifyInstance } from "fastify"
import { afterEach, beforeEach, expect, test } from "vitest"
import { createMemoryAgentSettings, type AgentSettings } from "../../src/server/engine/agentSettings.js"
import { declaredId, resolveRoleRun, roleKindOptions } from "../../src/server/engine/roleModels.js"
import { buildApp } from "../../src/server/http/app.js"
import { createPoller } from "../../src/server/engine/poller.js"
import { openProfile } from "../../src/server/settings/profile.js"
import { openSpaceHomes, type SpaceHomes } from "../../src/server/spaces/spaceHomes.js"
import { openStore, type Store } from "../../src/server/messages/store.js"
import { sessionHeaders } from "./session.js"
import { fakeEngine, sampleSnapshot, type FakeEngine } from "./fakes.js"
import { tempDir } from "./tempDir.js"

const KEY = "session-key-123"
const COOKIE = sessionHeaders(KEY)

test("order: the start's own choice, then the space's for the role, then the kind's default", () => {
  const stored = { builder: { model: "opus", effort: "high" }, reviewer: { model: "haiku" } }
  expect(resolveRoleRun({ kind: "claude", role: "builder", model: null, effort: null, stored })).toEqual({ model: "opus", effort: "high" })
  expect(resolveRoleRun({ kind: "claude", role: "builder", model: "sonnet", effort: "low", stored })).toEqual({ model: "sonnet", effort: "low" })
  expect(resolveRoleRun({ kind: "claude", role: "builder", model: "sonnet", effort: null, stored })).toEqual({ model: "sonnet", effort: "high" })
  expect(resolveRoleRun({ kind: "claude", role: "reviewer", model: null, effort: null, stored })).toEqual({ model: "haiku", effort: null })
  expect(resolveRoleRun({ kind: "claude", role: "quiet", model: null, effort: null, stored })).toEqual({ model: null, effort: null })
  expect(resolveRoleRun({ kind: "claude", role: "lead", model: null, effort: null, stored: {} })).toEqual({ model: null, effort: null })
})

test("a stored id the starting kind doesn't have falls back to the default, with no error", () => {
  const stored = { builder: { model: "opus", effort: "high" } }
  expect(resolveRoleRun({ kind: "codex", role: "builder", model: null, effort: null, stored })).toEqual({ model: null, effort: "high" })
  expect(resolveRoleRun({ kind: "kimi", role: "builder", model: null, effort: null, stored })).toEqual({ model: null, effort: null })
  const codex = { builder: { model: "gpt-6.2-sol" } }
  expect(resolveRoleRun({ kind: "codex", role: "builder", model: null, effort: null, stored: codex }).model).toBe("gpt-6.2-sol")
  expect(resolveRoleRun({ kind: "claude", role: "builder", model: null, effort: null, stored: codex }).model).toBeNull()
})

test("the pickers offer only what each kind declares, and only the kinds given", () => {
  const all = roleKindOptions(["claude", "codex", "kimi"])
  expect(all.map((kind) => kind.kind)).toEqual(["claude", "codex"])
  expect(all.find((kind) => kind.kind === "codex")?.models.map((model) => model.id)).toContain("gpt-6.2-sol")
  expect(all.find((kind) => kind.kind === "claude")?.models.map((model) => model.id)).not.toContain("gpt-6.2-sol")
  expect(roleKindOptions(["kimi"])).toEqual([])
  expect(declaredId("model", "gpt-6.2-sol")).toBe("gpt-6.2-sol")
  expect(declaredId("model", "opus")).toBe("claude-opus-5-5")
  expect(declaredId("model", "--evil")).toBeNull()
  expect(declaredId("effort", "high")).toBe("high")
})

let dir: string
let store: Store
let engine: FakeEngine
let app: FastifyInstance
let settings: AgentSettings
let homes: SpaceHomes

async function boot(): Promise<void> {
  engine = fakeEngine(sampleSnapshot())
  const poller = createPoller(engine, store)
  await poller.tick()
  settings = createMemoryAgentSettings()
  homes = await openSpaceHomes(dir)
  const profile = await openProfile(dir, { readGitConfig: async () => "", userName: () => "ada" })
  app = buildApp({ engine, store, poller, spaceHomes: homes, profile, sessionKey: KEY, hookToken: "t", webRoot: null, agentSettings: settings })
}

beforeEach(async () => {
  dir = await tempDir("got6-rolemodels-")
  store = await openStore(dir)
  await boot()
})
afterEach(async () => {
  await app.close()
  await rm(dir, { recursive: true, force: true })
})

const putRole = (payload: unknown) => app.inject({ method: "PUT", url: "/api/spaces/w1/role-models", headers: { ...COOKIE, "content-type": "application/json" }, payload: JSON.stringify(payload) })
const startAgent = (payload: Record<string, unknown>) => app.inject({ method: "POST", url: "/api/spaces/w1/agents", headers: COOKIE, payload: { name: "fresh", kind: "claude", cwd: dir, ...payload } })

test("the choice is saved with the space, listed for Settings, and survives a reopen", async () => {
  expect((await putRole({ role: "builder", model: "opus", effort: "high" })).statusCode).toBe(204)
  const view = (await app.inject({ method: "GET", url: "/api/spaces/w1/role-models", headers: COOKIE })).json()
  expect(view.roles.map((row: { role: string }) => row.role)).toEqual(["lead", "builder", "reviewer", "quiet"])
  expect(view.roles.find((row: { role: string }) => row.role === "builder")).toMatchObject({ model: "claude-opus-5-5", effort: "high" })
  expect(Array.isArray(view.kinds)).toBe(true)
  const space = sampleSnapshot().spaces.find((candidate) => candidate.id === "w1")
  if (!space) throw new Error("no w1")
  expect((await openSpaceHomes(dir)).roleModels(space)).toEqual({ builder: { model: "claude-opus-5-5", effort: "high" } })
  expect((await putRole({ role: "builder", model: null, effort: null })).statusCode).toBe(204)
  expect((await openSpaceHomes(dir)).roleModels(space)).toEqual({})
})

test("a value no kind declares, or a bad role, is refused and nothing is saved", async () => {
  expect((await putRole({ role: "builder", model: "nope" })).json()).toEqual({ error: "bad_model" })
  expect((await putRole({ role: "builder", effort: "turbo" })).json()).toEqual({ error: "bad_effort" })
  expect((await putRole({ role: "boss" })).json()).toEqual({ error: "bad_value" })
  expect((await app.inject({ method: "PUT", url: "/api/spaces/nope/role-models", headers: { ...COOKIE, "content-type": "application/json" }, payload: JSON.stringify({ role: "lead" }) })).statusCode).toBe(404)
})

test("a new agent uses its role's choice; the start's own model overrides; running agents are untouched", async () => {
  await putRole({ role: "builder", model: "opus", effort: "high" })
  await putRole({ role: "reviewer", model: "haiku" })
  expect((await startAgent({})).statusCode).toBe(201)
  expect(engine.starts.at(-1)).toEqual(["fresh", "claude", "w1:p9", ["--model", "claude-opus-5-5", "--effort", "high"]])
  expect(settings.model({ paneId: "w1:p9", name: "fresh" })).toBe("claude-opus-5-5")
  expect((await startAgent({ name: "rev", role: "reviewer" })).statusCode).toBe(201)
  expect(engine.starts.at(-1)?.[3]).toEqual(["--model", "claude-haiku-5-5"])
  expect((await startAgent({ name: "own", model: "sonnet" })).statusCode).toBe(201)
  expect(engine.starts.at(-1)?.[3]).toEqual(["--model", "claude-sonnet-5-5", "--effort", "high"])
  expect(settings.model({ paneId: "w1:p1", name: "alpha" })).toBeNull()
  expect((await startAgent({ name: "odd", role: "boss" })).json()).toEqual({ error: "bad_role" })
})

test("a space with no choice starts as before; a stored id the kind lacks starts with the default", async () => {
  expect((await startAgent({})).statusCode).toBe(201)
  expect(engine.starts.at(-1)).toEqual(["fresh", "claude", "w1:p9"])
  const space = sampleSnapshot().spaces.find((candidate) => candidate.id === "w1")
  if (!space) throw new Error("no w1")
  await homes.setRoleChoice(space, "quiet", { model: "gpt-6.2-sol", effort: null })
  expect((await startAgent({ name: "quiet1", role: "quiet" })).statusCode).toBe(201)
  expect(engine.starts.at(-1)?.[3]).toBeUndefined()
})
