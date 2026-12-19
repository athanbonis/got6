import { mkdir, rm } from "node:fs/promises"
import path from "node:path"
import type { FastifyInstance } from "fastify"
import { afterEach, beforeEach, expect, test } from "vitest"
import { createMemoryAgentSettings, type AgentSettings } from "../../src/server/engine/agentSettings.js"
import { buildApp } from "../../src/server/http/app.js"
import { createPoller } from "../../src/server/engine/poller.js"
import { openProfile } from "../../src/server/settings/profile.js"
import { openSpaceHomes, type SpaceHomes } from "../../src/server/spaces/spaceHomes.js"
import { openStore, type Store } from "../../src/server/messages/store.js"
import type { LiveAgent, WorktreeCleaner } from "../../src/server/worktrees/worktreeCleanup.js"
import type { CleanupChoice } from "../../src/server/worktrees/worktreeDecision.js"
import { createMemoryWorktreeRecords, type WorktreeRecord, type WorktreeRecords } from "../../src/server/worktrees/worktreeRecords.js"
import type { WorktreeInfo } from "../../src/shared/types.js"
import { fakeEngine, type FakeEngine } from "./fakes.js"
import { sessionHeaders } from "./session.js"
import { tempDir } from "./tempDir.js"

const KEY = "session-key-123"
const COOKIE = sessionHeaders(KEY)

let dir: string
let store: Store
let engine: FakeEngine
let app: FastifyInstance
let records: WorktreeRecords
let log: string[]
let cleanUps: { record: WorktreeRecord; choice: CleanupChoice; live: readonly LiveAgent[] }[]
let retires: { record: WorktreeRecord; live: readonly LiveAgent[]; extra: string | undefined }[]
let inspected: { record: WorktreeRecord; live: readonly LiveAgent[] }[]
let prepared: WorktreeRecord | null
let hooksReady: boolean
let poller: ReturnType<typeof createPoller>
let inspectPath: string | null
let homes: SpaceHomes
let settings: AgentSettings

const record = (paneId: string, name: string): WorktreeRecord => ({ paneId, name, repo: "C:/work/alpha", branch: `worktree-${name}`, base: "main" })

const fakeCleaner: WorktreeCleaner = {
  async prepare(agent, repo, branch) {
    log.push(`prepare ${branch}`)
    return prepared && { ...prepared, paneId: agent.paneId, name: agent.name, repo, branch }
  },
  async inspect(rec, live): Promise<WorktreeInfo> {
    inspected.push({ record: rec, live })
    return { paneId: rec.paneId, agentName: rec.name, branch: rec.branch, path: inspectPath, removable: inspectPath !== null, reason: null, canForce: false }
  },
  async cleanUp(rec, choice, live) {
    log.push(`cleanUp ${rec.paneId}`)
    cleanUps.push({ record: rec, choice, live })
    return `note for ${rec.name}`
  },
  async retire(rec, live, extra) {
    log.push(`retire ${rec.paneId}`)
    retires.push({ record: rec, live, extra })
    return { note: `retired ${rec.name}`, kept: false }
  },
}

beforeEach(async () => {
  dir = await tempDir("standup-wt-routes-")
  store = await openStore(dir)
  engine = fakeEngine()
  // A closed tab's panes leave the list.
  const close = engine.closeTab.bind(engine)
  engine.closeTab = async (tabId) => {
    log.push(`close ${tabId}`)
    const result = await close(tabId)
    if (engine.snap) engine.snap.agents = engine.snap.agents.filter((agent) => agent.tabId !== tabId)
    return result
  }
  poller = createPoller(engine, store)
  await poller.tick()
  records = createMemoryWorktreeRecords()
  log = []
  cleanUps = []
  retires = []
  inspected = []
  prepared = null
  hooksReady = false
  inspectPath = "C:/wt"
  homes = await openSpaceHomes(dir)
  settings = createMemoryAgentSettings()
  app = buildApp({
    engine,
    store,
    poller,
    spaceHomes: homes,
    worktreeHooksReady: async () => hooksReady,
    profile: await openProfile(dir, { readGitConfig: async () => "", userName: () => "ada" }),
    sessionKey: KEY,
    hookToken: "hook",
    webRoot: null,
    worktrees: records,
    worktreeCleaner: fakeCleaner,
    agentSettings: settings,
  })
})
afterEach(async () => {
  await app.close()
  await rm(dir, { recursive: true, force: true })
})

test("a start in its own worktree records it only when the cleaner says the branch is new", async () => {
  const repo = path.join(dir, "shop")
  await mkdir(path.join(repo, ".git"), { recursive: true })
  prepared = record("x", "x")
  const res = await app.inject({ method: "POST", url: "/api/spaces/w1/agents", headers: COOKIE, payload: { name: "fixer", kind: "claude", cwd: repo, worktree: true } })
  expect(res.statusCode).toBe(201)
  expect(log).toEqual(["prepare worktree-fixer"])
  expect(records.find({ paneId: "w1:p9", name: "fixer" })).toMatchObject({ repo, branch: "worktree-fixer" })

  // Not ours: nothing recorded, and a plain start never asks git.
  prepared = null
  engine.createResult = { ok: true, tabId: "w1:t8", paneId: "w1:p8" }
  await app.inject({ method: "POST", url: "/api/spaces/w1/agents", headers: COOKIE, payload: { name: "other", kind: "claude", cwd: repo, worktree: true } })
  expect(records.find({ paneId: "w1:p8", name: "other" })).toBeNull()
  log = []
  engine.createResult = { ok: true, tabId: "w1:t7", paneId: "w1:p7" }
  await app.inject({ method: "POST", url: "/api/spaces/w1/agents", headers: COOKIE, payload: { name: "plain", kind: "claude", cwd: repo } })
  expect(log).toEqual([])
})

test("start in main checkout: no worktree at start, a deferred record saved first; without the hooks, a worktree as today", async () => {
  const repo = path.join(dir, "shop")
  await mkdir(path.join(repo, ".git"), { recursive: true })
  prepared = record("x", "x")
  await homes.setStartInMain({ id: "w1", label: "alpha" }, true)
  const fallback = await app.inject({ method: "POST", url: "/api/spaces/w1/agents", headers: COOKIE, payload: { name: "early", kind: "claude", cwd: repo, worktree: true } })
  expect(fallback.statusCode).toBe(201)
  expect(engine.starts.at(-1)).toEqual(["early", "claude", "w1:p9", ["--worktree", "early"]])
  expect(records.find({ paneId: "w1:p9", name: "early" })?.deferred).toBeUndefined()

  hooksReady = true
  engine.createResult = { ok: true, tabId: "w1:t8", paneId: "w1:p8" }
  const res = await app.inject({ method: "POST", url: "/api/spaces/w1/agents", headers: COOKIE, payload: { name: "fixer", kind: "claude", cwd: repo, worktree: true, model: "claude-opus-5-5" } })
  expect(res.statusCode).toBe(201)
  expect(engine.creates.at(-1)).toEqual(["w1", repo, "fixer"])
  expect(engine.starts.at(-1)).toEqual(["fixer", "claude", "w1:p8", ["--model", "claude-opus-5-5"]])
  expect(records.find({ paneId: "w1:p8", name: "fixer" })).toMatchObject({ repo, branch: "worktree-fixer", deferred: { addDirs: [] } })

  // A branch that already exists: started in a worktree as today.
  prepared = null
  engine.createResult = { ok: true, tabId: "w1:t7", paneId: "w1:p7" }
  await app.inject({ method: "POST", url: "/api/spaces/w1/agents", headers: COOKIE, payload: { name: "old", kind: "claude", cwd: repo, worktree: true } })
  expect(engine.starts.at(-1)).toEqual(["old", "claude", "w1:p7", ["--worktree", "old"]])
})

// The hook routes ask git about the folder, which is slow on a busy Windows machine.
test("the first message tells an agent in the main checkout to enter its worktree; the hooks reach Got6 without a session", { timeout: 60_000 }, async () => {
  const repo = path.join(dir, "shop")
  await mkdir(path.join(repo, ".git"), { recursive: true })
  prepared = record("x", "x")
  hooksReady = true
  await homes.setStartInMain({ id: "w1", label: "alpha" }, true)
  await app.inject({ method: "POST", url: "/api/spaces/w1/agents", headers: COOKIE, payload: { name: "fixer", kind: "claude", cwd: repo, worktree: true } })
  engine.snap?.agents.push({ paneId: "w1:p9", tabId: "w1:t9", workspaceId: "w1", name: "fixer", agentType: "claude", status: "idle", sessionId: "s-9", cwd: repo })
  await poller.tick()
  expect((await app.inject({ method: "POST", url: "/api/messages", headers: COOKIE, payload: { paneId: "w1:p9", text: "fix the build" } })).statusCode).toBe(200)
  expect(engine.prompts[0][1]).toContain('call EnterWorktree with name "fixer"')
  const hook = { "x-hook-token": "hook" }
  const guard = await app.inject({ method: "POST", url: "/api/hook/guard", headers: hook, payload: { paneId: "w1:p9", cwd: repo, action: { kind: "edit", path: "a.ts" } } })
  expect([200, 204]).toContain(guard.statusCode)
  const enter = await app.inject({ method: "POST", url: "/api/hook/worktree", headers: hook, payload: { paneId: "w1:p9", cwd: repo } })
  expect([200, 204]).toContain(enter.statusCode)
})

test("a failed start in the main checkout leaves no record", async () => {
  const repo = path.join(dir, "shop")
  await mkdir(path.join(repo, ".git"), { recursive: true })
  prepared = record("x", "x")
  hooksReady = true
  await homes.setStartInMain({ id: "w1", label: "alpha" }, true)
  engine.startAgent = async () => ({ ok: false, detail: "no" })
  const res = await app.inject({ method: "POST", url: "/api/spaces/w1/agents", headers: COOKIE, payload: { name: "fixer", kind: "claude", cwd: repo, worktree: true } })
  expect(res.statusCode).toBe(502)
  expect(records.find({ paneId: "w1:p9", name: "fixer" })).toBeNull()
})

test("ending an agent that started in the main checkout and never made its worktree: no question, no cleanup, no note", async () => {
  await records.started("w1:p1", { ...record("w1:p1", "alpha"), deferred: { addDirs: [] } })
  inspectPath = null
  const info = await app.inject({ method: "GET", url: "/api/agents/w1:p1/worktree", headers: COOKIE })
  expect(info.json()).toEqual({ worktree: null })
  const res = await app.inject({ method: "DELETE", url: "/api/agents/w1:p1", headers: COOKIE, payload: { expectName: "alpha", removeWorktree: true } })
  expect(res.statusCode).toBe(204)
  expect(cleanUps).toEqual([])
  expect(store.notes()).toEqual([])
  expect(records.find({ paneId: "w1:p1", name: "alpha" })).toBeNull()
})

test("an agent that did enter its worktree is cleaned up as usual", async () => {
  await settings.setMine({ paneId: "w1:p1", name: "alpha" }, true)
  await records.started("w1:p1", { ...record("w1:p1", "alpha"), deferred: { addDirs: [] }, enteredAt: 1 })
  const res = await app.inject({ method: "DELETE", url: "/api/agents/w1:p1", headers: COOKIE, payload: { expectName: "alpha", removeWorktree: true } })
  expect(res.statusCode).toBe(204)
  expect(cleanUps).toHaveLength(1)
})

test("ending an agent Got6 did not give a worktree touches nothing", async () => {
  const res = await app.inject({ method: "DELETE", url: "/api/agents/w1:p1", headers: COOKIE, payload: { removeWorktree: true, removeAnyway: true } })
  expect(res.statusCode).toBe(204)
  expect(cleanUps).toEqual([])
  expect(store.notes()).toEqual([])
  const info = await app.inject({ method: "GET", url: "/api/agents/w1:p2/worktree", headers: COOKIE })
  expect(info.json()).toEqual({ worktree: null })
})

test("ending cleans up after the tab is closed, with the owner's choice, and notes the result", async () => {
  await settings.setMine({ paneId: "w1:p1", name: "alpha" }, true)
  await records.started("w1:p1", record("w1:p1", "alpha"))
  const res = await app.inject({ method: "DELETE", url: "/api/agents/w1:p1", headers: COOKIE, payload: { expectName: "alpha", removeWorktree: true } })
  expect(res.statusCode).toBe(204)
  expect(log).toEqual(["close w1:t1", "cleanUp w1:p1"])
  expect(cleanUps[0].choice).toEqual({ remove: true, anyway: false })
  // The ended pane is no longer live when the cleaner decides.
  expect(cleanUps[0].live.map((agent) => agent.paneId)).toEqual(["w1:p2", "w1:p3"])
  expect(store.notes()).toMatchObject([{ workspaceId: "w1", paneId: "w1:p1", agentName: "alpha", text: "note for alpha" }])
  expect(records.find({ paneId: "w1:p1", name: "alpha" })).toBeNull()
})

test("extra worktrees follow the agent's own, never removed anyway, each with its note", async () => {
  await settings.setMine({ paneId: "w1:p1", name: "alpha" }, true)
  await records.started("w1:p1", { ...record("w1:p1", "alpha"), extras: [{ repo: "C:/work/api", folder: "C:/work/api/.claude/worktrees/alpha", base: null }] })
  const res = await app.inject({ method: "DELETE", url: "/api/agents/w1:p1", headers: COOKIE, payload: { expectName: "alpha", removeWorktree: true, removeAnyway: true } })
  expect(res.statusCode).toBe(204)
  expect(cleanUps.map((entry) => [entry.record.repo, entry.record.branch, entry.record.base, entry.choice])).toEqual([
    ["C:/work/alpha", "worktree-alpha", "main", { remove: true, anyway: true }],
    ["C:/work/api", "worktree-alpha", null, { remove: true, anyway: false }],
  ])
  expect(store.notes().map((note) => note.text)).toEqual(["note for alpha", "note for alpha"])
  expect(records.find({ paneId: "w1:p1", name: "alpha" })).toBeNull()
})

test("remove anyway reaches the cleaner only when sent as true; no choice means keep", async () => {
  await settings.setMine({ paneId: "w1:p1", name: "alpha" }, true)
  await settings.setMine({ paneId: "w1:p2", name: "beta" }, true)
  await records.started("w1:p1", record("w1:p1", "alpha"))
  await records.started("w1:p2", record("w1:p2", "beta"))
  await app.inject({ method: "DELETE", url: "/api/agents/w1:p1", headers: COOKIE, payload: { removeWorktree: true, removeAnyway: true } })
  await app.inject({ method: "DELETE", url: "/api/agents/w1:p2", headers: COOKIE, payload: { removeWorktree: "true" } })
  expect(cleanUps.map((call) => call.choice)).toEqual([
    { remove: true, anyway: true },
    { remove: false, anyway: false },
  ])
})

test("the dialog's check leaves the ending agents out of the live list", async () => {
  await records.started("w1:p1", record("w1:p1", "alpha"))
  const one = await app.inject({ method: "GET", url: "/api/agents/w1:p1/worktree", headers: COOKIE })
  expect(one.json()).toMatchObject({ worktree: { paneId: "w1:p1", branch: "worktree-alpha", removable: true } })
  expect(inspected[0].live.map((agent) => agent.paneId)).toEqual(["w1:p2", "w1:p3"])
  const space = await app.inject({ method: "GET", url: "/api/spaces/w1/worktrees", headers: COOKIE })
  expect(space.json()).toMatchObject({ worktrees: [{ paneId: "w1:p1" }] })
  expect(inspected[1].live).toEqual([])
})

test("closing a space applies each agent's choice", async () => {
  await settings.setMine({ paneId: "w1:p1", name: "alpha" }, true)
  await settings.setMine({ paneId: "w1:p2", name: "beta" }, true)
  await records.started("w1:p1", record("w1:p1", "alpha"))
  await records.started("w1:p2", record("w1:p2", "beta"))
  const res = await app.inject({
    method: "DELETE",
    url: "/api/spaces/w1",
    headers: COOKIE,
    payload: { confirmName: "alpha", removeWorktrees: ["w1:p1", "w1:p2"], removeAnyway: ["w1:p2"] },
  })
  expect(res.statusCode).toBe(204)
  expect(cleanUps.map((call) => [call.record.paneId, call.choice])).toEqual([
    ["w1:p1", { remove: true, anyway: false }],
    ["w1:p2", { remove: true, anyway: true }],
  ])
  expect(store.notes().map((note) => note.text)).toEqual(["note for alpha", "note for beta"])
})

test("ending an agent that is not mine saves and removes its worktrees, whatever the dialog sent, and notes the result", async () => {
  await records.started("w1:p1", { ...record("w1:p1", "alpha"), extras: [{ repo: "C:/work/api", folder: "C:/work/api/.claude/worktrees/alpha", base: null }] })
  const res = await app.inject({ method: "DELETE", url: "/api/agents/w1:p1", headers: COOKIE, payload: { expectName: "alpha" } })
  expect(res.statusCode).toBe(204)
  expect(cleanUps).toEqual([])
  expect(retires.map((entry) => [entry.record.repo, entry.extra])).toEqual([
    ["C:/work/alpha", undefined],
    ["C:/work/api", "api"],
  ])
  // The ended pane is no longer live when the cleaner decides.
  expect(retires[0].live.map((agent) => agent.paneId)).toEqual(["w1:p2", "w1:p3"])
  expect(store.notes().map((note) => note.text)).toEqual(["retired alpha", "retired alpha"])
  expect(records.find({ paneId: "w1:p1", name: "alpha" })).toBeNull()
})

test("an agent marked mine keeps today's rules on end", async () => {
  await settings.setMine({ paneId: "w1:p1", name: "alpha" }, true)
  await records.started("w1:p1", record("w1:p1", "alpha"))
  await app.inject({ method: "DELETE", url: "/api/agents/w1:p1", headers: COOKIE, payload: { expectName: "alpha" } })
  expect(retires).toEqual([])
  expect(cleanUps.map((call) => call.choice)).toEqual([{ remove: false, anyway: false }])
})

test("an agent in a shared tab keeps today's rules on end", async () => {
  engine.snap!.agents.push({ paneId: "w1:p4", tabId: "w1:t1", workspaceId: "w1", name: "delta", agentType: "claude", status: "idle", sessionId: null, cwd: "C:/work/alpha" })
  await records.started("w1:p1", record("w1:p1", "alpha"))
  await poller.tick()
  await app.inject({ method: "DELETE", url: "/api/agents/w1:p1", headers: COOKIE, payload: { expectName: "alpha", removeWorktree: true } })
  expect(retires).toEqual([])
  expect(cleanUps.map((call) => call.choice)).toEqual([{ remove: true, anyway: false }])
})

test("closing a space retires the worktrees of agents that are not mine and keeps mine under today's rules", async () => {
  await settings.setMine({ paneId: "w1:p2", name: "beta" }, true)
  await records.started("w1:p1", record("w1:p1", "alpha"))
  await records.started("w1:p2", record("w1:p2", "beta"))
  const res = await app.inject({ method: "DELETE", url: "/api/spaces/w1", headers: COOKIE, payload: { confirmName: "alpha" } })
  expect(res.statusCode).toBe(204)
  expect(retires.map((entry) => entry.record.paneId)).toEqual(["w1:p1"])
  expect(cleanUps.map((call) => [call.record.paneId, call.choice])).toEqual([["w1:p2", { remove: false, anyway: false }]])
})

test("the dialog's check marks a worktree that will be retired, but not for mine or a shared tab", async () => {
  await records.started("w1:p1", record("w1:p1", "alpha"))
  await records.started("w1:p2", record("w1:p2", "beta"))
  await settings.setMine({ paneId: "w1:p2", name: "beta" }, true)
  const space = await app.inject({ method: "GET", url: "/api/spaces/w1/worktrees", headers: COOKIE })
  expect(space.json().worktrees.map((info: WorktreeInfo) => [info.paneId, info.retire])).toEqual([
    ["w1:p1", true],
    ["w1:p2", undefined],
  ])
})
