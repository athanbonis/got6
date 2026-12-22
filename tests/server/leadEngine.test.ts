import { readdir, readFile, writeFile } from "node:fs/promises"
import path from "node:path"
import Fastify, { type FastifyInstance } from "fastify"
import { afterEach, beforeEach, expect, test } from "vitest"
import { LEAD_HEADER } from "../../src/server/core/leadHeader.js"
import { checkLeadEngineBody, parseLeadEngine, resolveLeadEngine, type LeadFacts } from "../../src/server/settings/leadEngine.js"
import { registerLeadEngineRoutes } from "../../src/server/settings/leadEngineRoutes.js"
import { openLeadEngineStore } from "../../src/server/settings/leadEngineStore.js"
import { oldProviders } from "./oldProviders.js"
import { openProvidersStore } from "../../src/server/settings/providersStore.js"
import { removeTempDir, tempDir } from "./tempDir.js"

const KEY = "sk-test-0123456789abcdef"

// A machine: which kinds are installed, whose login is known missing, which providers are ready.
const machine = (patch: Partial<LeadFacts> = {}): LeadFacts => ({
  kinds: ["claude", "codex"],
  allKinds: ["claude", "antigravity", "codex"],
  installed: () => true,
  loginWorks: async () => true,
  providerKind: (kind) => kind === "claude",
  providerReady: () => false,
  ...patch,
})

test("automatic: an existing install keeps the first kind's own login", async () => {
  expect(await resolveLeadEngine(null, machine({ providerReady: () => true }))).toEqual({ ok: true, run: { kind: "claude", provider: null, model: null, automatic: true } })
})

test("automatic: a login that cannot be told still counts as the login", async () => {
  const run = await resolveLeadEngine(null, machine({ loginWorks: async () => null, providerReady: () => true }))
  expect(run).toMatchObject({ ok: true, run: { kind: "claude", provider: null } })
})

test("automatic never picks a provider: a ready provider and a signed-out login still give provider null", async () => {
  const facts = machine({ kinds: ["claude"], loginWorks: async () => false, providerReady: (id) => id === "openrouter" })
  expect(await resolveLeadEngine(null, facts)).toEqual({ ok: true, run: { kind: "claude", provider: null, model: null, automatic: true } })
})

test("automatic: another kind that is signed in leads", async () => {
  const facts = machine({ loginWorks: async (kind) => kind === "codex", providerReady: () => true })
  expect(await resolveLeadEngine(null, facts)).toMatchObject({ ok: true, run: { kind: "codex", provider: null } })
})

test("automatic: nothing works keeps the old behaviour, the first installed kind", async () => {
  expect(await resolveLeadEngine(null, machine({ loginWorks: async () => false }))).toMatchObject({ ok: true, run: { kind: "claude", provider: null } })
  expect(await resolveLeadEngine(null, machine({ installed: () => false }))).toEqual({ ok: false, error: "no_lead_kind" })
})

test("a file that cannot be used refuses; it is never automatic", async () => {
  expect(await resolveLeadEngine(null, machine(), true)).toEqual({ ok: false, error: "bad_choice" })
})

test("a choice is used as it is: never a quiet fall back to another login or provider", async () => {
  const facts = machine({ loginWorks: async () => false, providerReady: () => false })
  expect(await resolveLeadEngine({ kind: "claude", provider: "openrouter", model: null }, facts)).toEqual({ ok: true, run: { kind: "claude", provider: "openrouter", model: null, automatic: false } })
  expect(await resolveLeadEngine({ kind: "antigravity", provider: null, model: null }, facts)).toEqual({ ok: false, error: "bad_choice" })
})

test("the body: automatic, a kind, a provider with a model; anything else is refused", () => {
  const facts = machine()
  expect(checkLeadEngineBody({ auto: true }, facts)).toEqual({ ok: true, choice: null })
  expect(checkLeadEngineBody({ auto: true, kind: "claude" }, facts).ok).toBe(false)
  expect(checkLeadEngineBody({ kind: "claude", provider: "openrouter", model: "anthropic/claude-sonnet-4.5" }, facts)).toEqual({ ok: true, choice: { kind: "claude", provider: "openrouter", model: "anthropic/claude-sonnet-4.5" } })
  expect(checkLeadEngineBody({ kind: "claude", model: "opus" }, facts).ok).toBe(false)
  expect(checkLeadEngineBody({ kind: "codex", provider: "openrouter" }, facts).ok).toBe(false)
  expect(checkLeadEngineBody({ kind: "antigravity" }, facts).ok).toBe(false)
  expect(checkLeadEngineBody({ kind: "claude", provider: "No Way!" }, facts).ok).toBe(false)
  expect(checkLeadEngineBody({ kind: "claude", provider: "openrouter", model: "bad model; rm" }, facts).ok).toBe(false)
  expect(checkLeadEngineBody("claude", facts).ok).toBe(false)
})

test("a damaged file, or a kind that cannot lead, is unusable; no file is automatic", () => {
  expect(parseLeadEngine("{nope", machine())).toBe("unusable")
  expect(parseLeadEngine(JSON.stringify({ kind: "gone" }), machine())).toBe("unusable")
  expect(parseLeadEngine(JSON.stringify({ auto: true }), machine())).toBeNull()
})

let dir: string
let app: FastifyInstance
let opened: { settled(): Promise<void> }[] = []

beforeEach(async () => {
  dir = await tempDir("got6-lead-engine-")
  const facts = machine()
  const providers = openProvidersStore({ dir: oldProviders(dir), env: () => ({ OR_KEY: KEY }) })
  const store = openLeadEngineStore(dir, () => facts)
  opened = [providers, store]
  await providers.setConfig("openrouter", { enabled: true, keyEnv: "OR_KEY" })
  app = Fastify()
  registerLeadEngineRoutes(app, { store, facts: () => machine({ providerReady: (id) => providers.ready(id) }), label: (kind) => kind.toUpperCase(), providers: () => providers.view().map((one) => ({ id: one.id, label: one.shown, enabled: one.config.enabled, ready: providers.ready(one.id) })) })
  await app.ready()
})
afterEach(async () => {
  await app.close()
  const waiting = opened.map((one) => one.settled())
  opened = []
  await removeTempDir(dir, waiting)
})

test("the view lists every choice with whether it could lead and whether it is ready, and never a key", async () => {
  const view = (await app.inject({ method: "GET", url: "/api/lead-desk/engine" })).json()
  expect(view.choice).toBeNull()
  expect(view.effective).toMatchObject({ ok: true, run: { kind: "claude", provider: null, automatic: true } })
  const find = (kind: string, provider: string | null) => view.choices.find((c: { kind: string; provider: string | null }) => c.kind === kind && c.provider === provider)
  expect(find("antigravity", null)).toMatchObject({ canLead: false, ready: false })
  expect(find("codex", null)).toMatchObject({ canLead: true })
  expect(find("claude", "openrouter")).toMatchObject({ canLead: true, ready: true })
  expect(find("claude", "bedrock")).toMatchObject({ canLead: true, ready: false })
  expect(find("codex", "openrouter")).toBeUndefined()
  expect(JSON.stringify(view)).not.toContain(KEY)
})

test("the view says whether each own login works: true, false or unknown", async () => {
  const store = openLeadEngineStore(dir, () => machine())
  opened.push(store)
  const facts = machine({ loginWorks: async (kind) => (kind === "claude" ? false : null) })
  const second = Fastify()
  registerLeadEngineRoutes(second, { store, facts: () => facts, label: (kind) => kind })
  const view = (await second.inject({ method: "GET", url: "/api/lead-desk/engine" })).json()
  await second.close()
  const find = (kind: string) => view.choices.find((c: { kind: string; provider: string | null }) => c.kind === kind && c.provider === null)
  expect(find("claude")).toMatchObject({ login: false, ready: false })
  expect(find("codex")).toMatchObject({ login: null, ready: true })
  expect(find("antigravity")).toMatchObject({ login: null, ready: false })
})

test("the view says which kinds lead held, only when they can lead", async () => {
  const store = openLeadEngineStore(dir, () => machine())
  opened.push(store)
  const facts = machine({ held: (kind) => kind === "codex" || kind === "antigravity" })
  const second = Fastify()
  registerLeadEngineRoutes(second, { store, facts: () => facts, label: (kind) => kind })
  const view = (await second.inject({ method: "GET", url: "/api/lead-desk/engine" })).json()
  await second.close()
  const find = (kind: string) => view.choices.find((c: { kind: string; provider: string | null }) => c.kind === kind && c.provider === null)
  expect(find("codex").held).toBe(true)
  expect(find("claude").held).toBeUndefined()
  expect(find("antigravity").held).toBeUndefined()
})

test("a damaged saved file refuses the start; a failed save changes nothing", async () => {
  await writeFile(path.join(dir, "lead-engine.json"), "{nope")
  const store = openLeadEngineStore(dir, () => machine())
  expect(store.unusable()).toBe(true)
  const blocked = await tempDir("got6-lead-engine-")
  const failing = openLeadEngineStore(path.join(blocked, "file", "sub"), () => machine())
  await writeFile(path.join(blocked, "file"), "x")
  await expect(failing.set({ kind: "claude", provider: null, model: null })).rejects.toThrow()
  expect(failing.get()).toBeNull()
  await removeTempDir(blocked, [failing.settled()])
})

test("the owner sets a choice; it is saved as names only and goes back to automatic", async () => {
  const put = await app.inject({ method: "PUT", url: "/api/lead-desk/engine", payload: { kind: "claude", provider: "openrouter", model: "anthropic/claude-sonnet-4.5" } })
  expect(put.statusCode).toBe(204)
  expect((await app.inject({ method: "GET", url: "/api/lead-desk/engine" })).json().effective).toMatchObject({ run: { provider: "openrouter", model: "anthropic/claude-sonnet-4.5", automatic: false } })
  const saved = await readFile(path.join(dir, "lead-engine.json"), "utf8")
  expect(JSON.parse(saved)).toEqual({ kind: "claude", provider: "openrouter", model: "anthropic/claude-sonnet-4.5" })
  expect(saved).not.toContain(KEY)
  expect((await app.inject({ method: "PUT", url: "/api/lead-desk/engine", payload: { auto: true } })).statusCode).toBe(204)
  expect((await readdir(dir)).includes("lead-engine.json")).toBe(false)
})

test("the lead cannot change it; a bad value or a provider that is off is refused", async () => {
  expect((await app.inject({ method: "PUT", url: "/api/lead-desk/engine", payload: { kind: "claude", provider: "openrouter" }, headers: { [LEAD_HEADER]: "1" } })).statusCode).toBe(403)
  expect((await app.inject({ method: "PUT", url: "/api/lead-desk/engine", payload: { kind: "claude", provider: "No Way!" } })).statusCode).toBe(400)
  expect((await app.inject({ method: "PUT", url: "/api/lead-desk/engine", payload: { kind: "claude", provider: "bedrock" } })).statusCode).toBe(409)
  expect((await app.inject({ method: "GET", url: "/api/lead-desk/engine" })).json().choice).toBeNull()
})

test("automatic never falls back to a kind that is not installed, even when its login is known missing", async () => {
  const facts = machine({ installed: (kind) => kind === "codex", loginWorks: async () => false, providerReady: () => true })
  expect(await resolveLeadEngine(null, facts)).toEqual({ ok: true, run: { kind: "codex", provider: null, model: null, automatic: true } })
})

test("automatic refuses when no kind that can lead is installed, whatever a provider offers", async () => {
  const facts = machine({ installed: () => false, providerReady: () => true })
  expect(await resolveLeadEngine(null, facts)).toEqual({ ok: false, error: "no_lead_kind" })
})

test("automatic: a login check that fails counts as not known, so the kind still leads", async () => {
  const facts = machine({ loginWorks: async () => Promise.reject(new Error("no answer")) })
  expect(await resolveLeadEngine(null, facts)).toMatchObject({ ok: true, run: { kind: "claude", provider: null } })
})

test("the body takes a login model and an effort the kind offers; a model the login does not offer is refused", () => {
  const facts = machine({ loginModel: (kind, model) => (kind === "claude" && model === "claude-opus-5-6" ? model : null), effortOf: (_kind, effort) => (effort === "high" ? "high" : null) })
  expect(checkLeadEngineBody({ kind: "claude", model: "claude-opus-5-6", effort: "high" }, facts)).toEqual({ ok: true, choice: { kind: "claude", provider: null, model: "claude-opus-5-6", effort: "high" } })
  expect(checkLeadEngineBody({ kind: "claude", provider: "openrouter", model: "openai/gpt-5", effort: "high" }, facts)).toEqual({ ok: true, choice: { kind: "claude", provider: "openrouter", model: "openai/gpt-5", effort: "high" } })
  expect(checkLeadEngineBody({ kind: "claude", effort: "" }, facts)).toEqual({ ok: true, choice: { kind: "claude", provider: null, model: null } })
  expect(checkLeadEngineBody({ kind: "claude", model: "opus" }, facts).ok).toBe(false)
  expect(checkLeadEngineBody({ kind: "codex", model: "claude-opus-5-6" }, facts).ok).toBe(false)
  expect(checkLeadEngineBody({ kind: "claude", effort: "max!" }, facts).ok).toBe(false)
  expect(checkLeadEngineBody({ kind: "claude", effort: 3 }, facts).ok).toBe(false)
})
