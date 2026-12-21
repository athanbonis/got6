import { rm } from "node:fs/promises"
import type { FastifyInstance } from "fastify"
import { afterEach, beforeEach, expect, test } from "vitest"
import { buildApp } from "../../src/server/http/app.js"
import { createPoller, type Poller } from "../../src/server/engine/poller.js"
import { openStore, type NewMessage, type Store } from "../../src/server/messages/store.js"
import { openSpaceHomes } from "../../src/server/spaces/spaceHomes.js"
import { openProfile } from "../../src/server/settings/profile.js"
import { createOutbox, parseOutbox } from "../../src/server/restart/outbox.js"
import { continueText, createCutOff, parseCutOff } from "../../src/server/restart/cutOff.js"
import { fakeEngine, sampleSnapshot, type FakeEngine } from "./fakes.js"
import { tempDir } from "./tempDir.js"

let dir: string
let store: Store
let engine: FakeEngine
let poller: Poller
let app: FastifyInstance | null = null

beforeEach(async () => {
  dir = await tempDir("got6-restart-safe-")
  store = await openStore(dir)
  const snap = sampleSnapshot()
  // gamma as a kind Got6 sends to.
  snap.agents = snap.agents.map((agent) => (agent.name === "gamma" ? { ...agent, agentType: "claude" } : agent))
  engine = fakeEngine(snap)
  poller = createPoller(engine, store)
  app = null
})
afterEach(async () => {
  await app?.close()
  await rm(dir, { recursive: true, force: true })
})

test("after a stop: a prompt never typed goes once, a cut-off agent is told once, and the busy set is saved", async () => {
  const logs: string[] = []
  const outboxSaved: string[] = []
  const cutOffSaved: string[] = []
  const at = "2026-12-21T10:00:00.000Z"
  const outbox = createOutbox(async (text) => void outboxSaved.push(text), [{ id: "o1", paneId: "w1:p1", name: "alpha", text: "Fix the test.", message: { kind: "prompt", paneId: "w1:p1", workspaceId: "w1", agentName: "alpha", agentType: "claude", text: "Fix the test.", queued: false } as unknown as NewMessage, typed: false, at }])
  const cutOff = createCutOff(async (text) => void cutOffSaved.push(text), [{ paneId: "w1:p3", name: "gamma", helpers: 1 }])
  app = await buildApp({
    engine,
    spaceHomes: await openSpaceHomes(dir),
    profile: await openProfile(dir, { readGitConfig: async () => "", userName: () => "ada" }),
    store,
    poller,
    sessionKey: "k",
    hookToken: "hook-token",
    webRoot: null,
    restart: { outbox, cutOff, log: (line) => void logs.push(line) },
  })
  await app.ready()
  await poller.tick()
  await poller.tick()
  const texts = engine.prompts.map(([paneId, text]) => `${paneId} ${text}`)
  expect(texts.filter((one) => one.startsWith("w1:p1 ") && one.includes("Fix the test."))).toHaveLength(1)
  expect(texts.filter((one) => one.startsWith("w1:p3 ") && one.includes(continueText(1)))).toHaveLength(1)
  expect(store.all().filter((m) => m.kind === "prompt" && m.text === "Fix the test.")).toHaveLength(1)
  expect(parseOutbox(outboxSaved.at(-1) ?? null)).toEqual([])
  // beta works (sample snapshot): it is what a stop now would cut off; gamma was told.
  expect(parseCutOff(cutOffSaved.at(-1) ?? null).map((one) => one.name)).toEqual(["beta"])
  expect(logs.filter((line) => line.startsWith("Got6 restarted while"))).toEqual(["Got6 restarted while these were working: @gamma (1 helper). Each is told once to check and continue."])
})

test("a cut-off agent that can't be told is named in the lead's one line", async () => {
  engine = fakeEngine(sampleSnapshot()) // gamma is a kind Got6 doesn't send to
  poller = createPoller(engine, store)
  const logs: string[] = []
  const cutOff = createCutOff(async () => undefined, [{ paneId: "w1:p3", name: "gamma", helpers: 0 }])
  app = await buildApp({
    engine,
    spaceHomes: await openSpaceHomes(dir),
    profile: await openProfile(dir, { readGitConfig: async () => "", userName: () => "ada" }),
    store,
    poller,
    sessionKey: "k",
    hookToken: "hook-token",
    webRoot: null,
    restart: { outbox: createOutbox(async () => undefined), cutOff, log: (line) => void logs.push(line) },
  })
  await app.ready()
  await poller.tick()
  await poller.tick()
  expect(engine.prompts).toEqual([])
  expect(logs).toEqual(["Got6 restarted while these were working: @gamma. Each is told once to check and continue. not told: gamma (unsupported_agent)."])
})
