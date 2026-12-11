import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import type { FastifyInstance } from "fastify"
import { afterEach, beforeEach, expect, test } from "vitest"
import { createMemoryAgentSettings, type AgentSettings } from "../../src/server/engine/agentSettings.js"
import { buildApp } from "../../src/server/http/app.js"
import type { EngineSnapshot } from "../../src/server/engine/engine.js"
import { createPoller, type Poller } from "../../src/server/engine/poller.js"
import { openProfile } from "../../src/server/settings/profile.js"
import { openSpaceHomes } from "../../src/server/spaces/spaceHomes.js"
import { openStore, type Store } from "../../src/server/messages/store.js"
import { createUsageTracker, parseUsageBody, type UsageTracker } from "../../src/server/usage/usage.js"
import { sessionHeaders } from "./session.js"
import { fakeEngine, sampleSnapshot, type FakeEngine } from "./fakes.js"

const KEY = "session-key-123"
const TOKEN = "hook-token-456"
const COOKIE = sessionHeaders(KEY)
const ALPHA = { paneId: "w1:p1", name: "alpha" }

let dir: string
let store: Store
let engine: FakeEngine
let poller: Poller
let app: FastifyInstance
let settings: AgentSettings
let usage: UsageTracker

async function setup(snap: EngineSnapshot = sampleSnapshot()): Promise<void> {
  engine = fakeEngine(snap)
  poller = createPoller(engine, store)
  await poller.tick()
  settings = createMemoryAgentSettings()
  usage = createUsageTracker()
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
    usage,
  })
}

beforeEach(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), "got6-model-"))
  store = await openStore(dir)
  await setup()
})
afterEach(async () => {
  await app.close()
  await rm(dir, { recursive: true, force: true })
})

async function state(): Promise<{ agents: { paneId: string; model: string | null }[]; models: Record<string, unknown> }> {
  return (await app.inject({ method: "GET", url: "/api/state", headers: COOKIE })).json()
}

async function modelOf(paneId: string): Promise<string | null | undefined> {
  return (await state()).agents.find((agent) => agent.paneId === paneId)?.model
}

test("state lists the models per supported agent type, ids and labels only", async () => {
  const { models } = await state()
  expect(models).toEqual({
    claude: [
      { id: "claude-fable-5-2", label: "Fable 5.2" },
      { id: "claude-opus-5-5", label: "Opus 5.5" },
      { id: "claude-sonnet-5-5", label: "Sonnet 5.5" },
      { id: "claude-haiku-5-5", label: "Haiku 5.5" },
    ],
    antigravity: [],
    grok: [],
    codex: ["gpt-6.2-astra", "gpt-6.2-sol", "gpt-6.1-sol", "gpt-6.1-terra", "gpt-6-luna"].map((id) => expect.objectContaining({ id })),
    kimi: [],
  })
  expect(await modelOf("w1:p1")).toBeNull()
})

function report(modelId: string, at: number): void {
  const body = parseUsageBody({ paneId: "w1:p1", sessionId: "s-1", modelId, context: { size: null, usedPercentage: null }, limits: { fiveHour: null, sevenDay: null }, costUsd: null })
  if (body === null) throw new Error("bad body")
  usage.report({ paneId: "w1:p1", workspaceId: "w1", name: "alpha", agentType: "claude" }, body, at)
}

test("the agent's model shows the start choice's label until the agent reports it, then the reported model", async () => {
  await settings.started(ALPHA, "claude-opus-5-5", false)
  expect(await modelOf("w1:p1")).toBe("Opus 5.5")
  report("claude-opus-5-5[1m]", 1000)
  expect(await modelOf("w1:p1")).toBe("Opus 5.5 (1M)")
  // Switched since: the choice shows until the agent reports it.
  await settings.setModel(ALPHA, "claude-haiku-5-5")
  expect(await modelOf("w1:p1")).toBe("Haiku 5.5")
  expect(await modelOf("w1:p2")).toBeNull()
})

test("an agent saved with an old alias shows the versioned model", async () => {
  await settings.started(ALPHA, "opus", false)
  expect(await modelOf("w1:p1")).toBe("Opus 5.5")
  report("claude-opus-5-5", 1000)
  expect(await modelOf("w1:p1")).toBe("Opus 5.5")
})

test("with no choice, an unknown reported model shows as its cut id", async () => {
  report("invented-model-with-a-long-name-x", 2000)
  expect(await modelOf("w1:p1")).toBe("invented-model-with-a-l…")
})

function startAgent(payload: Record<string, unknown>) {
  return app.inject({ method: "POST", url: "/api/spaces/w1/agents", headers: COOKIE, payload: { name: "fresh", kind: "claude", cwd: dir, ...payload } })
}

test("starting without a model passes no model argument", async () => {
  expect((await startAgent({})).statusCode).toBe(201)
  expect((await startAgent({ name: "fresh2", model: null })).statusCode).toBe(201)
  expect(engine.starts).toEqual([
    ["fresh", "claude", "w1:p9"],
    ["fresh2", "claude", "w1:p9"],
  ])
})

test("starting with a model passes the adapter's start arguments and remembers it", async () => {
  expect((await startAgent({ model: "opus" })).statusCode).toBe(201)
  expect(engine.starts).toEqual([["fresh", "claude", "w1:p9", ["--model", "claude-opus-5-5"]]])
  expect(settings.model({ paneId: "w1:p9", name: "fresh" })).toBe("claude-opus-5-5")
})

test("a start with a model not in the list is 400 bad_model and creates nothing", async () => {
  for (const model of ["gpt", "", 5, "--dangerously-skip-permissions"]) {
    const res = await startAgent({ model })
    expect(res.statusCode).toBe(400)
    expect(res.json()).toEqual({ error: "bad_model" })
  }
  expect(engine.creates).toEqual([])
  expect(engine.starts).toEqual([])
})

test("own worktree and a model give the worktree arguments, then the model arguments", async () => {
  const wt = path.join(dir, "wt")
  await mkdir(wt)
  await writeFile(path.join(wt, ".git"), "gitdir: ../shop/.git/worktrees/wt\n")
  expect((await startAgent({ cwd: wt, worktree: true, model: "claude-sonnet-5-5" })).statusCode).toBe(201)
  expect(engine.starts).toEqual([["fresh", "claude", "w1:p9", ["--worktree", "fresh", "--model", "claude-sonnet-5-5"]]])
})

test("a new agent started into a reused pane inherits no delegate or model", async () => {
  const reused = { paneId: "w1:p9", name: "fresh" }
  await settings.setDelegate(reused, true)
  await settings.started(reused, "opus", false)
  await settings.setDelegate(reused, true)
  expect((await startAgent({ lead: false })).statusCode).toBe(201)
  expect(settings.delegate(reused)).toBe(false)
  expect(settings.model(reused)).toBeNull()
})

test("a new agent leads with helpers unless the start turns it off", async () => {
  expect((await startAgent({})).statusCode).toBe(201)
  expect(settings.delegate({ paneId: "w1:p9", name: "fresh" })).toBe(true)
  expect((await startAgent({ name: "fresh2", model: "claude-opus-5-5", lead: false })).statusCode).toBe(201)
  expect(settings.delegate({ paneId: "w1:p9", name: "fresh2" })).toBe(false)
  expect(settings.model({ paneId: "w1:p9", name: "fresh2" })).toBe("claude-opus-5-5")
  expect(settings.delegate(ALPHA)).toBe(false)
})
