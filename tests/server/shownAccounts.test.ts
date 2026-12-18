import type { FastifyInstance } from "fastify"
import { afterEach, beforeEach, expect, test } from "vitest"
import { buildApp } from "../../src/server/http/app.js"
import { usageOwner } from "../../src/server/engine/adapters.js"
import { createPoller } from "../../src/server/engine/poller.js"
import { openStore } from "../../src/server/messages/store.js"
import { createMemoryFirstRun } from "../../src/server/settings/firstRunStore.js"
import { leadFacts } from "../../src/server/settings/leadFacts.js"
import { openLeadEngineStore, type LeadEngineStore } from "../../src/server/settings/leadEngineStore.js"
import { openProfile } from "../../src/server/settings/profile.js"
import { oldProviders } from "./oldProviders.js"
import { openProvidersStore } from "../../src/server/settings/providersStore.js"
import { openSpaceHomes } from "../../src/server/spaces/spaceHomes.js"
import { runsOnProvider, shownAccounts, usesOwnLogin, type LoginFacts } from "../../src/server/usage/shownAccounts.js"
import { createUsageTracker } from "../../src/server/usage/usage.js"
import { EMPTY_PROGRESS, withPicks } from "../../src/shared/firstRun.js"
import type { AccountUsage } from "../../src/shared/types.js"
import { fakeEngine, sampleSnapshot } from "./fakes.js"
import { sessionHeaders } from "./session.js"
import { makeTempDir, removeTempDir } from "./tempDir.js"

const agent = (agentType: string, over: { paneId?: string; name?: string; provider?: boolean } = {}) => ({ paneId: "w1:p1", name: "ada-agent", agentType, provider: false, ...over })
type TestAgent = ReturnType<typeof agent>

// Nothing picked or chosen, no agents, and automatic finds nothing.
const facts = (over: Partial<LoginFacts<TestAgent>> = {}): LoginFacts<TestAgent> => ({
  picks: [],
  leadChoice: null,
  automaticKind: async () => null,
  agents: [],
  past: () => [],
  onProvider: (one) => one.provider,
  startedOnProvider: () => false,
  ...over,
})
const claude = (over: Partial<LoginFacts<TestAgent>>) => usesOwnLogin("claude", facts(over))
const automaticClaude = async () => "claude"

test("a kind picked in Setup uses its own login", async () => {
  expect(await claude({ picks: ["claude"] })).toBe(true)
  expect(await claude({ picks: ["codex", "claude"] })).toBe(true)
})

test("only OpenRouter, an own API or another agent picked: no, also when automatic would name the kind", async () => {
  for (const picks of [["openrouter"], ["custom"], ["codex"], ["codex", "kimi", "openrouter"]]) expect(await claude({ picks, automaticKind: automaticClaude })).toBe(false)
})

test("the lead's choice counts on the kind's own login, not on a provider or another kind", async () => {
  expect(await claude({ picks: ["codex"], leadChoice: { kind: "claude", provider: null } })).toBe(true)
  expect(await claude({ leadChoice: { kind: "claude", provider: "openrouter" }, automaticKind: automaticClaude })).toBe(false)
  expect(await claude({ leadChoice: { kind: "codex", provider: null }, automaticKind: automaticClaude })).toBe(false)
})

test("an agent on the own login counts whatever was picked; one on a provider or of another kind does not", async () => {
  expect(await claude({ picks: ["openrouter"], agents: [agent("claude")] })).toBe(true)
  expect(await claude({ picks: ["openrouter"], leadChoice: { kind: "claude", provider: "openrouter" }, agents: [agent("claude")] })).toBe(true)
  expect(await claude({ picks: ["openrouter"], agents: [agent("claude", { provider: true }), agent("codex")] })).toBe(false)
})

test("nothing picked: the automatic lead's kind counts, another kind does not", async () => {
  expect(await claude({ automaticKind: automaticClaude })).toBe(true)
  expect(await claude({ automaticKind: async () => "codex" })).toBe(false)
  expect(await claude({})).toBe(false)
})

test("nothing picked and automatic finds no such lead: someone who used the kind before still counts", async () => {
  const past = () => [agent("claude", { paneId: "w9:p9" })]
  expect(await claude({ past })).toBe(true)
  expect(await claude({ past, automaticKind: async () => "codex" })).toBe(true)
  expect(await claude({ past, startedOnProvider: () => true })).toBe(false)
  expect(await claude({ past: () => [agent("codex", { paneId: "w9:p9" })] })).toBe(false)
  // Once the owner picked or chose something, only that and the agents there now count.
  expect(await claude({ past, picks: ["codex"] })).toBe(false)
  expect(await claude({ past, leadChoice: { kind: "claude", provider: "openrouter" } })).toBe(false)
})

test("a message of an agent still there does not count as earlier use: what it runs on now decides", async () => {
  expect(await claude({ agents: [agent("claude", { provider: true })], past: () => [agent("claude")] })).toBe(false)
})

test("automatic is not asked when an earlier answer settles it", async () => {
  const automaticKind = async (): Promise<string | null> => {
    throw new Error("asked")
  }
  expect(await claude({ picks: ["claude"], automaticKind })).toBe(true)
  expect(await claude({ picks: ["codex"], automaticKind })).toBe(false)
})

test("only an unused own login is left out; added accounts and accounts with no owner stay", async () => {
  const account = (owner: string | null): AccountUsage => ({ owner, fiveHour: null, sevenDay: null, at: 1, problem: "sign in" })
  const accounts = [account("Claude"), account("Claude - Work"), account("Codex"), account(null)]
  const logins = [{ accountLabel: "Claude", kind: "claude" }, { accountLabel: "Codex", kind: "codex" }]
  expect((await shownAccounts(accounts, logins, facts({ picks: ["codex"] }))).map((a) => a.owner)).toEqual(["Claude - Work", "Codex", null])
  expect(await shownAccounts(accounts, logins, facts({ picks: ["claude", "codex"] }))).toEqual(accounts)
})

test("what an agent runs on: its start decides, then an old session is the own login, then its first run's choice", () => {
  const can = { providerKind: true, started: false, startedOn: null, first: () => "openrouter" }
  expect(runsOnProvider({ sessionId: null }, can)).toBe(true)
  expect(runsOnProvider({ sessionId: "s-1" }, can)).toBe(false)
  expect(runsOnProvider({ sessionId: null }, { ...can, first: () => null })).toBe(false)
  expect(runsOnProvider({ sessionId: "s-1" }, { ...can, started: true, startedOn: "openrouter" })).toBe(true)
  expect(runsOnProvider({ sessionId: null }, { ...can, started: true })).toBe(false)
  expect(runsOnProvider({ sessionId: null }, { ...can, providerKind: false })).toBe(false)
})

// The same through /api/state, with a signed-out Claude: a fake engine only; no real agent starts and no login is read.
const KEY = "session-key-123"
const NOTE = "Sign in to Claude Code"
let dir: string
let app: FastifyInstance | null = null
let choice: LeadEngineStore
let providers: ReturnType<typeof openProvidersStore>
let settled: () => Promise<unknown>[] = () => []
// The kinds whose own login works here; none at first. Fixed, so no login or program on this computer is looked at.
let signedIn: string[] = []

beforeEach(async () => {
  dir = await makeTempDir("got6-shown-accounts-")
  signedIn = []
})
afterEach(async () => {
  await app?.close()
  app = null
  await removeTempDir(dir, settled())
})

async function stateWith(agentTypes: readonly string[]) {
  const base = sampleSnapshot()
  const first = base.agents[0]!
  const agents = agentTypes.map((agentType, i) => ({ ...first, paneId: `w1:p${i + 1}`, name: `agent-${i + 1}`, agentType, sessionId: null }))
  const store = await openStore(dir)
  const engine = fakeEngine({ ...base, agents })
  const poller = createPoller(engine, store)
  await poller.tick()
  const leadNow = () => ({ ...leadFacts({ loginWorks: async (kind) => signedIn.includes(kind), providerReady: () => false }), installed: () => true })
  choice = openLeadEngineStore(dir, leadNow)
  providers = openProvidersStore({ dir: oldProviders(dir), env: () => ({ OR_KEY: "sk-test-0123456789abcdef" }) })
  settled = () => [providers.settled(), choice.settled()]
  const usage = createUsageTracker()
  usage.reportPlan({ accountLabel: usageOwner("claude") ?? "", kind: "claude", problem: NOTE, at: 1 })
  const firstRun = createMemoryFirstRun()
  const profile = await openProfile(dir, { readGitConfig: async () => "", userName: () => "ada" })
  const built = buildApp({ engine, store, poller, usage, spaceHomes: await openSpaceHomes(dir), profile, sessionKey: KEY, hookToken: "t", webRoot: null, providers, leadEngine: { store: choice, facts: leadNow }, setup: { firstRun, check: async () => { throw new Error("no checks here") } } })
  app = built
  const problems = async (): Promise<(string | null)[]> => {
    const reply = await built.inject({ method: "GET", url: "/api/state", headers: sessionHeaders(KEY) })
    expect(reply.statusCode).toBe(200)
    return (reply.json() as { accounts: AccountUsage[] }).accounts.map((account) => account.problem)
  }
  return { problems, pick: (picks: string[]) => firstRun.save(withPicks(EMPTY_PROGRESS, picks)), agents, store }
}

test("/api/state: the note follows the picks and the lead's choice at once", async () => {
  const { problems, pick } = await stateWith(["codex"])
  // Nothing picked: automatic would run the lead on Claude.
  expect(await problems()).toEqual([NOTE])
  await pick(["openrouter"])
  expect(await problems()).toEqual([])
  await choice.set({ kind: "claude", provider: "openrouter", model: null })
  expect(await problems()).toEqual([])
  await choice.set({ kind: "claude", provider: null, model: null })
  expect(await problems()).toEqual([NOTE])
  await choice.set(null)
  await pick(["claude"])
  expect(await problems()).toEqual([NOTE])
})

test("/api/state: a Claude agent on its own login keeps the note; on a provider it does not", async () => {
  const { problems, pick, agents } = await stateWith(["claude"])
  await pick(["openrouter"])
  expect(await problems()).toEqual([NOTE])
  await providers.setConfig("openrouter", { enabled: true, keyEnv: "OR_KEY" })
  expect(await providers.setAgent(agents[0]!, "openrouter")).toBe(true)
  expect(await problems()).toEqual([])
})

test("/api/state: nothing picked, Claude signed out and Codex signed in: automatic leads with Codex, so no note", async () => {
  const { problems } = await stateWith([])
  // Nothing signed in yet, as on a new install: the note shows.
  expect(await problems()).toEqual([NOTE])
  signedIn = ["codex"]
  expect(await problems()).toEqual([])
  signedIn = ["claude", "codex"]
  expect(await problems()).toEqual([NOTE])
})

test("/api/state: the same, but a Claude agent was used before: the note stays", async () => {
  signedIn = ["codex"]
  const { problems, store } = await stateWith([])
  await store.add({ kind: "reply", workspaceId: "w9", paneId: "w9:p9", agentName: "bo-agent", agentType: "claude", text: "Done.", transcriptPath: "" })
  expect(await problems()).toEqual([NOTE])
})

test("/api/state: Codex chosen for the lead, or leading: no note, also with nothing signed in", async () => {
  const { problems } = await stateWith(["codex"])
  await choice.set({ kind: "codex", provider: null, model: null })
  expect(await problems()).toEqual([])
})
