import type { FastifyInstance } from "fastify"
import { afterEach, beforeEach, expect, test } from "vitest"
import { LEAD_HEADER } from "../../src/server/core/leadHeader.js"
import type { GitRunner } from "../../src/server/core/git.js"
import { createMemoryAgentSettings, type AgentSettings } from "../../src/server/engine/agentSettings.js"
import type { EngineSnapshot } from "../../src/server/engine/engine.js"
import { createPoller, type Poller } from "../../src/server/engine/poller.js"
import { placesView } from "../../src/server/engine/placeRoutes.js"
import { TAKEOVER_LINE } from "../../src/server/handover/handoverText.js"
import { memoryNotebooks } from "../../src/server/handover/notebooks.js"
import { buildApp } from "../../src/server/http/app.js"
import { openStore, type Store } from "../../src/server/messages/store.js"
import type { LeadFacts } from "../../src/server/settings/leadEngine.js"
import { openLeadEngineStore } from "../../src/server/settings/leadEngineStore.js"
import { openProfile } from "../../src/server/settings/profile.js"
import { openProvidersStore } from "../../src/server/settings/providersStore.js"
import { openSpaceHomes } from "../../src/server/spaces/spaceHomes.js"
import { fakeEngine, fakeEvents, sampleSnapshot, withStatus, type FakeEngine } from "./fakes.js"
import { oldProviders } from "./oldProviders.js"
import { sessionHeaders } from "./session.js"
import { removeTempDir, tempDir } from "./tempDir.js"

// The model picker's switch, through the app with the fake engine: same place, another place (fresh or back to an earlier
// session), mid-turn, not ready, a failed start, and the lead's tools kept out.

const KEY = "session-key-123"
const COOKIE = sessionHeaders(KEY)
const ALPHA = { paneId: "w1:p1", name: "alpha" }
const BETA = { paneId: "w1:p2", name: "beta" }

let dir: string
let store: Store
let engine: FakeEngine
let poller: Poller
let settings: AgentSettings
let providers: ReturnType<typeof openProvidersStore>
let leadChoice: ReturnType<typeof openLeadEngineStore>
let app: FastifyInstance
let codexSignedIn = true

const facts = (): LeadFacts => ({
  kinds: ["claude", "codex"],
  allKinds: ["claude", "codex"],
  installed: () => true,
  loginWorks: async (kind) => (kind === "codex" ? codexSignedIn : true),
  providerKind: (kind) => kind === "claude",
  providerReady: (id) => providers.ready(id),
})

const git: GitRunner = async (_cwd, args) => {
  const out: Record<string, string> = { "rev-parse": "fix/parser\n", log: "abc1234 Fix the parser\n", status: "", "rev-list": "0\n" }
  const stdout = out[args[0] as string]
  return stdout === undefined ? { code: 1, stdout: "", stderr: "" } : { code: 0, stdout, stderr: "" }
}

async function setup(snap: EngineSnapshot = sampleSnapshot()): Promise<void> {
  engine = fakeEngine(snap)
  poller = createPoller(engine, store)
  await poller.tick()
  settings = createMemoryAgentSettings()
  const profile = await openProfile(dir, { readGitConfig: async () => "", userName: () => "ada" })
  app = buildApp({ engine, store, poller, spaceHomes: await openSpaceHomes(dir), profile, sessionKey: KEY, hookToken: "t", webRoot: null, agentSettings: settings, replies: { events: fakeEvents() }, notebooks: memoryNotebooks(), git, providers, leadEngine: { store: leadChoice, facts }, placeKinds: () => ["claude", "codex"] })
}

beforeEach(async () => {
  dir = await tempDir("got6-place-")
  store = await openStore(dir)
  codexSignedIn = true
  providers = openProvidersStore({ dir: oldProviders(dir), env: () => ({ OR_KEY: "sk-test-0123456789abcdef" }) })
  await providers.setConfig("openrouter", { enabled: true, keyEnv: "OR_KEY" })
  leadChoice = openLeadEngineStore(dir, facts)
  await setup()
})
afterEach(async () => {
  await app.close()
  await removeTempDir(dir, [providers.settled(), leadChoice.settled()])
})

const put = (who: { paneId: string; name: string }, pick: Record<string, unknown>, headers: Record<string, string> = COOKIE) =>
  app.inject({ method: "PUT", url: `/api/agents/${encodeURIComponent(who.paneId)}/place`, headers: { ...headers, "content-type": "application/json" }, payload: JSON.stringify({ expectName: who.name, provider: null, model: null, effort: null, ...pick }) })
const notes = () => store.notes().map((note) => note.text)
const sent = () => engine.prompts.map(([, text]) => text)

// The note is built off the guard; a few polls start the new session.
async function settle(): Promise<void> {
  for (let tries = 0; tries < 50 && engine.fresh.length === 0; tries++) {
    await poller.tick()
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
  await poller.tick()
}

test("the places: each kind's login, then each provider on the kind that takes one, with why one is not ready", async () => {
  codexSignedIn = false
  const res = await app.inject({ method: "GET", url: "/api/places", headers: COOKIE })
  const places = res.json().places as { key: string; label: string; state: string; models: string }[]
  expect(places.map((place) => [place.key, place.label, place.state, place.models])).toEqual([
    ["claude", "Claude login", "ready", "kind"],
    ["codex", "Codex", "signed-out", "kind"],
    ["claude:openrouter", "OpenRouter", "ready", "live"],
    ["claude:custom", expect.any(String), "off", "kind"],
  ])
  expect(res.body).not.toContain("sk-test")
})

test("a kind that isn't installed shows last as not installed, and can't be switched to", async () => {
  const places = await placesView({ kinds: () => ["claude"], allKinds: () => ["claude", "codex", "kimi"], loginWorks: async () => true })
  expect(places.map((place) => [place.key, place.state])).toEqual([
    ["claude", "ready"],
    ["codex", "not-installed"],
    ["kimi", "not-installed"],
  ])
  expect(places[1]?.detail).toMatch(/^Needs .+ on this computer$/)
  expect((await placesView({ kinds: () => ["claude"], loginWorks: async () => true })).map((place) => place.key)).toEqual(["claude"])
})

test("Bedrock is hidden until tested: not a place to switch to, but an agent pinned to it keeps it and can change its model", async () => {
  await providers.setConfig("bedrock", { enabled: true, region: "us-east-1" })
  expect(((await app.inject({ method: "GET", url: "/api/places", headers: COOKIE })).json().places as { key: string }[]).map((place) => place.key)).not.toContain("claude:bedrock")
  const lead = (await app.inject({ method: "GET", url: "/api/lead-desk/engine", headers: COOKIE })).json() as { choices: { provider: string | null }[]; providers: { id: string }[] }
  expect([lead.choices.some((one) => one.provider === "bedrock"), lead.providers.some((one) => one.id === "bedrock")]).toEqual([false, false])
  expect((await put(ALPHA, { kind: "claude", provider: "bedrock" })).json()).toMatchObject({ error: "not_ready" })
  expect(await providers.switchAgent(ALPHA, "bedrock", "anthropic.claude-sonnet")).toBe(true)
  expect(providers.startFor({ kind: "claude", agent: ALPHA, space: { id: "s1", label: "one" }, lead: false, fresh: false })).toMatchObject({ ok: true, provider: { id: "bedrock" } })
  expect((await put(ALPHA, { kind: "claude", provider: "bedrock", model: "anthropic.claude-opus" })).json()).toEqual({ done: "same" })
  expect([providers.startedProvider(ALPHA), providers.agentModel(ALPHA)]).toEqual(["bedrock", "anthropic.claude-opus"])
})

test("same place: the model and effort apply in the same session, its process ends, and a quiet line says so", async () => {
  const res = await put(ALPHA, { kind: "claude", model: "claude-sonnet-5-5", effort: "high" })
  expect([res.statusCode, res.json()]).toEqual([200, { done: "same" }])
  expect(settings.model(ALPHA)).toBe("claude-sonnet-5-5")
  expect(settings.effort(ALPHA)).toBe("high")
  expect(engine.stops).toEqual(["w1:p1"])
  expect(engine.fresh).toEqual([])
  expect(notes()).toEqual([expect.stringMatching(/^alpha switches to Sonnet 5\.5 and .* effort from its next message\.$/)])
  // Undo is the same call back: the defaults again.
  expect((await put(ALPHA, { kind: "claude" })).json()).toEqual({ done: "same" })
  expect([settings.model(ALPHA), settings.effort(ALPHA)]).toEqual([null, null])
  expect((await put(ALPHA, { kind: "claude" })).json()).toEqual({ done: "none" })
})

test("another place: a fresh session with the built handover note, the old one kept, the pick saved", async () => {
  const res = await put(ALPHA, { kind: "claude", provider: "openrouter", model: "openai/gpt-5" })
  expect([res.statusCode, res.json()]).toEqual([200, { done: "fresh" }])
  await settle()
  expect(engine.fresh).toEqual([["w1:p1", null]])
  expect(engine.freshTo).toEqual([{ kind: "claude", resumeId: null, provider: null }])
  expect(providers.startedProvider(ALPHA)).toBe("openrouter")
  expect(providers.agentModel(ALPHA)).toBe("openai/gpt-5")
  expect(sent()).toHaveLength(1)
  expect(sent()[0]?.startsWith(TAKEOVER_LINE)).toBe(true)
  expect(sent()[0]).toContain("Branch: fix/parser")
  expect(notes()).toContain("alpha moved from Claude login to OpenRouter: a fresh session with a handover note, same folder and branch. The old session is kept.")
})

test("back to a place it ran on: its earlier session resumes with a gap note", async () => {
  engine.shifts.set("w1:p1", [{ sessionId: "s-codex", endedAt: Date.now() - 20 * 60_000, kind: "codex", provider: null }])
  expect((await put(ALPHA, { kind: "codex" })).json()).toEqual({ done: "resume" })
  await settle()
  expect(engine.freshTo).toEqual([{ kind: "codex", resumeId: "s-codex", provider: null }])
  expect(sent()).toHaveLength(1)
  expect(sent()[0]).toMatch(/^You are back in this session after 20 min on Claude login\./)
  expect(notes()).toContain("alpha is back on Codex in its earlier session, with a note on what happened since.")
})

test("a place that is not ready is refused with why, and nothing changes", async () => {
  codexSignedIn = false
  const signedOut = await put(ALPHA, { kind: "codex" })
  expect([signedOut.statusCode, signedOut.json()]).toEqual([422, { error: "not_ready", note: "Codex isn't signed in." }])
  const off = await put(ALPHA, { kind: "claude", provider: "bedrock" })
  expect([off.statusCode, off.json().error]).toEqual([422, "not_ready"])
  expect(engine.fresh).toEqual([])
  expect(engine.stops).toEqual([])
  expect(providers.startedProvider(ALPHA)).toBeNull()
})

test("a failed start leaves the agent where it was and says so", async () => {
  await settings.setModel(ALPHA, "claude-sonnet-5-5")
  engine.freshResult = { ok: false, error: "failed", detail: "no codex" }
  expect((await put(ALPHA, { kind: "codex" })).json()).toEqual({ done: "fresh" })
  await settle()
  expect(settings.model(ALPHA)).toBe("claude-sonnet-5-5")
  expect(providers.startedProvider(ALPHA)).toBeNull()
  expect(sent()).toEqual([])
  expect(notes()).toContain("alpha could not start on Codex, so it stays on Claude login. Nothing was lost.")
})

test("mid-turn: refused unless asked to switch after the turn; then it goes once the turn ends", async () => {
  const busy = await put(BETA, { kind: "claude", model: "claude-sonnet-5-5" })
  expect([busy.statusCode, busy.json()]).toEqual([409, { error: "agent_busy" }])
  const queued = await put(BETA, { kind: "claude", model: "claude-sonnet-5-5", when: "after-turn" })
  expect(queued.json()).toEqual({ done: "queued" })
  expect(notes()).toEqual(["beta switches to Sonnet 5.5 after this turn."])
  await poller.tick()
  expect(settings.model(BETA)).toBeNull()
  engine.snap = withStatus(sampleSnapshot(), "w1:p2", "idle")
  await poller.tick()
  expect(settings.model(BETA)).toBe("claude-sonnet-5-5")
  expect(engine.stops).toEqual(["w1:p2"])
  expect(notes()).toContain("beta switches to Sonnet 5.5 from its next message.")
})

test("the lead's tools cannot use it; bad picks are refused", async () => {
  expect((await put(ALPHA, { kind: "codex" }, { ...COOKIE, [LEAD_HEADER]: "1" })).statusCode).toBe(403)
  expect((await put(ALPHA, { kind: "claude", model: "no-such-model" })).json()).toEqual({ error: "bad_model" })
  expect((await put(ALPHA, { kind: "codex", provider: "openrouter" })).json()).toEqual({ error: "bad_value" })
  expect((await put(ALPHA, { kind: "antigravity" })).json()).toEqual({ error: "bad_value" })
  expect((await put({ paneId: "w1:p1", name: "other" }, { kind: "codex" })).json()).toEqual({ error: "changed" })
  expect((await put(ALPHA, { kind: "claude", when: "later" })).statusCode).toBe(400)
})

test("an agent's place now: its pick, a queued switch, and whether it is mid-turn", async () => {
  await settings.setModel(ALPHA, "claude-sonnet-5-5")
  const alpha = await app.inject({ method: "GET", url: `/api/agents/${encodeURIComponent("w1:p1")}/place`, headers: COOKIE })
  expect(alpha.json()).toEqual({ current: { kind: "claude", provider: null, model: "claude-sonnet-5-5", effort: null }, modelLabel: "Sonnet 5.5", queued: null, queuedAccount: null, lead: false, busy: false, accounts: null })
  await put(BETA, { kind: "codex", when: "after-turn" })
  const beta = await app.inject({ method: "GET", url: `/api/agents/${encodeURIComponent("w1:p2")}/place`, headers: COOKIE })
  expect(beta.json()).toMatchObject({ queued: { kind: "codex" }, busy: true })
  expect((await app.inject({ method: "GET", url: "/api/agents/nope/place", headers: COOKIE })).statusCode).toBe(404)
})
