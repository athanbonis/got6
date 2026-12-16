import { writeFile } from "node:fs/promises"
import path from "node:path"
import type { FastifyInstance } from "fastify"
import { afterEach, beforeEach, expect, test } from "vitest"
import { runGit } from "../../src/server/core/git.js"
import { createMemoryEngineEvents } from "../../src/server/engine/engineEvents.js"
import { createPoller } from "../../src/server/engine/poller.js"
import { buildApp } from "../../src/server/http/app.js"
import { createMemoryLeadDesk } from "../../src/server/lead/leadDesk.js"
import { createLeadDone } from "../../src/server/lead/leadDone.js"
import { memoryPeopleFiles, openPeople } from "../../src/server/lead/people.js"
import { openStore } from "../../src/server/messages/store.js"
import { openLeadEngineStore, type LeadEngineStore } from "../../src/server/settings/leadEngineStore.js"
import { leadFacts } from "../../src/server/settings/leadFacts.js"
import { openProfile } from "../../src/server/settings/profile.js"
import { openProvidersStore } from "../../src/server/settings/providersStore.js"
import { memorySpaceDecisions } from "../../src/server/spaces/spaceDecisions.js"
import { openSpaceHomes } from "../../src/server/spaces/spaceHomes.js"
import { fakeEngine, sampleSnapshot, type FakeEngine } from "./fakes.js"
import { sessionHeaders } from "./session.js"
import { makeTempDir, removeTempDir } from "./tempDir.js"

// The lead's start with a chosen provider, through the app: a fake engine only; no real agent starts.

const KEY = "session-key-123"
let dir: string
let engine: FakeEngine
let app: FastifyInstance
let providers: ReturnType<typeof openProvidersStore>
let choice: LeadEngineStore
let poller: ReturnType<typeof createPoller>

beforeEach(async () => {
  dir = await makeTempDir("got6-lead-engine-start-")
  const root = path.join(dir, "Got6")
  const store = await openStore(dir)
  engine = fakeEngine(sampleSnapshot())
  poller = createPoller(engine, store)
  await poller.tick()
  const facts = () => leadFacts({ loginWorks: async () => true, providerReady: (id) => providers.ready(id) })
  choice = openLeadEngineStore(dir, facts)
  providers = openProvidersStore({ dir, env: () => ({ OR_KEY: "sk-test-0123456789abcdef" }), leadChoice: () => choice.get() })
  const profile = await openProfile(dir, { readGitConfig: async () => "", userName: () => "ada" })
  app = buildApp({ engine, store, poller, spaceHomes: await openSpaceHomes(dir), profile, sessionKey: KEY, hookToken: "t", webRoot: null, people: await openPeople(memoryPeopleFiles()), leadDesk: createMemoryLeadDesk(), leadDone: createLeadDone({ append: async () => undefined }), managed: { root, git: runGit }, decisions: memorySpaceDecisions(root), replies: { events: createMemoryEngineEvents() }, schedule: { initial: null, save: () => undefined }, providers, leadEngine: { store: choice, facts } })
})
afterEach(async () => {
  await app.close()
  await removeTempDir(dir, [providers.settled(), choice.settled()])
})

const start = () => app.inject({ method: "POST", url: "/api/lead-desk/start", headers: sessionHeaders(KEY) })

test("a chosen provider that is off refuses the start: 409 provider_off, no space or tab made, nothing started", async () => {
  await choice.set({ kind: "claude", provider: "openrouter", model: null })
  const refused = await start()
  expect(refused.statusCode).toBe(409)
  expect(refused.json()).toEqual({ error: "provider_off" })
  expect(engine.workspaceCreates).toEqual([])
  expect(engine.starts).toEqual([])
})

test("an unusable saved file refuses the start with bad_choice and makes nothing", async () => {
  await writeFile(path.join(dir, "lead-engine.json"), "{nope")
  const refused = await start()
  expect(refused.statusCode).toBe(422)
  expect(refused.json()).toEqual({ error: "bad_choice" })
  expect(engine.workspaceCreates).toEqual([])
  expect(engine.starts).toEqual([])
})

test("a provider start that fails says why in plain words; a normal-login failure keeps the generic code only", async () => {
  await providers.setConfig("openrouter", { enabled: true, keyEnv: "OR_KEY" })
  await choice.set({ kind: "claude", provider: "openrouter", model: null })
  engine.startResult = { ok: false, detail: "OpenRouter needs its key in the environment variable OR_KEY.", providerNote: "OpenRouter needs its key in the environment variable OR_KEY." }
  const refused = await start()
  expect(refused.statusCode).toBe(502)
  expect(refused.json()).toEqual({ error: "start_failed", note: "OpenRouter needs its key in the environment variable OR_KEY." })
  // A general failure on a provider run (program missing, bad folder) has a detail but no provider note: generic code only.
  engine.startResult = { ok: false, detail: "spawn /home/ada/bin/claude --api-key sk-test ENOENT" }
  const general = await start()
  expect(general.json()).toEqual({ error: "start_failed" })
  await choice.set(null)
  engine.startResult = { ok: false, detail: "C:/secret/path exploded" }
  const plain = await start()
  expect(plain.json()).toEqual({ error: "start_failed" })
})

test("the lead's first message after a start carries the connectors line of the login it runs on now", async () => {
  const started = (await start()).json()
  const paneId = started.paneId as string
  engine.snap?.agents.push({ paneId, tabId: "w1:t9", workspaceId: started.workspaceId, name: "Got6", agentType: "claude", status: "idle", sessionId: "s-lead", cwd: dir })
  await poller.tick()
  // The engine pins the provider when the lead's session starts; the role text, read at the first message, follows the pin.
  await providers.setConfig("openrouter", { enabled: true, keyEnv: "OR_KEY" })
  await choice.set({ kind: "claude", provider: "openrouter", model: null })
  expect(providers.startFor({ kind: "claude", agent: { paneId, name: "Got6" }, space: { id: "w", label: "Lead desk" }, lead: true, fresh: true })?.ok).toBe(true)
  engine.prompts.length = 0
  const sent = await app.inject({ method: "POST", url: "/api/messages", headers: { ...sessionHeaders(KEY), "content-type": "application/json" }, payload: { paneId, text: "hello" } })
  expect(sent.statusCode).toBe(200)
  const text = engine.prompts.map(([, prompt]) => prompt).join("\n")
  expect(text).toContain("claude.ai connectors are not available to you")
  expect(text).not.toContain("adds it in claude.ai connector settings")
})
