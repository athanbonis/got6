import { mkdtemp, rm } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import type { FastifyInstance } from "fastify"
import { afterEach, beforeEach, expect, test } from "vitest"
import { buildApp } from "../../src/server/http/app.js"
import type { EngineSnapshot } from "../../src/server/engine/engine.js"
import { freshFolder } from "../../src/server/handover/freshStart.js"
import { createPoller } from "../../src/server/engine/poller.js"
import { openProfile } from "../../src/server/settings/profile.js"
import { openSpaceHomes } from "../../src/server/spaces/spaceHomes.js"
import { openStore, type Store } from "../../src/server/messages/store.js"
import type { WorktreeRecord } from "../../src/server/worktrees/worktreeRecords.js"
import { sessionHeaders } from "./session.js"
import { fakeEngine, sampleSnapshot, withStatus, type FakeEngine } from "./fakes.js"

const KEY = "session-key-123"
const COOKIE = sessionHeaders(KEY)

let dir: string
let store: Store
let engine: FakeEngine
let app: FastifyInstance

async function setup(snap: EngineSnapshot = sampleSnapshot()): Promise<void> {
  engine = fakeEngine(snap)
  const poller = createPoller(engine, store)
  await poller.tick()
  const profile = await openProfile(dir, { readGitConfig: async () => "", userName: () => "ada" })
  app = buildApp({ engine, store, poller, spaceHomes: await openSpaceHomes(dir), profile, sessionKey: KEY, hookToken: "t", webRoot: null })
}

beforeEach(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), "got6-own-commands-"))
  store = await openStore(dir)
  await setup()
})
afterEach(async () => {
  await app.close()
  await rm(dir, { recursive: true, force: true })
})

function send(text: string) {
  return app.inject({ method: "POST", url: "/api/messages", headers: COOKIE, payload: { paneId: "w1:p1", text } })
}

function fresh(payload: unknown, paneId = "w1:p1") {
  return app.inject({ method: "POST", url: `/api/agents/${encodeURIComponent(paneId)}/fresh`, headers: { ...COOKIE, "content-type": "application/json" }, payload: JSON.stringify(payload) })
}

test("a command Got6 does itself is never sent to the agent; other commands go as typed", async () => {
  for (const text of ["/model sonnet", "/effort high", "/rename fixer", "/clear"]) {
    const res = await send(text)
    expect([res.statusCode, res.json()]).toEqual([409, { error: "got6_command" }])
  }
  expect(engine.prompts).toEqual([])
  expect(store.all()).toEqual([])
  expect((await send("/compact")).statusCode).toBe(200)
  expect(engine.prompts).toEqual([["w1:p1", "/compact"]])
})

test("an idle agent starts a new session: no resume, a note says so, nothing is typed", async () => {
  expect((await fresh({ expectName: "alpha" })).statusCode).toBe(204)
  expect(engine.fresh).toEqual([["w1:p1", null]])
  expect(engine.prompts).toEqual([])
  expect(store.notes().map((note) => note.text)).toEqual(["alpha starts a new conversation from its next message."])
})

test("a fresh start is refused while busy, for another agent, or when the engine fails", async () => {
  expect((await fresh({ expectName: "beta" })).json()).toEqual({ error: "changed" })
  expect((await fresh({})).statusCode).toBe(400)
  expect((await fresh({ expectName: "x" }, "w9:p9")).statusCode).toBe(404)
  engine.freshResult = { ok: false, error: "failed", detail: "boom" }
  expect([(await fresh({ expectName: "alpha" })).statusCode, store.notes()]).toEqual([502, []])
  await app.close()
  await setup(withStatus(sampleSnapshot(), "w1:p1", "working"))
  const res = await fresh({ expectName: "alpha" })
  expect([res.statusCode, res.json()]).toEqual([409, { error: "agent_busy" }])
  expect(engine.fresh).toEqual([])
})

const RECORD: WorktreeRecord = { paneId: "w1:p1", name: "fixer", repo: "C:/repo/sub", branch: "worktree-fixer", base: "main" }

test("a fresh session starts in the agent's worktree when it is on disk", async () => {
  const top = path.join(dir, "repo")
  const folderFor = (repoTop: string, name: string) => path.join(repoTop, ".claude", "worktrees", name)
  const deps = { folderFor, mainCheckout: async () => top, isDirectory: async (folder: string) => folder === folderFor(top, "fixer") }
  expect(await freshFolder(RECORD, deps)).toBe(folderFor(top, "fixer"))
  expect(await freshFolder(null, deps)).toBeNull()
  expect(await freshFolder(RECORD, { ...deps, isDirectory: async () => false })).toBeNull()
  expect(await freshFolder(RECORD, { ...deps, mainCheckout: async () => null })).toBeNull()
  expect(await freshFolder(RECORD, { mainCheckout: deps.mainCheckout, isDirectory: deps.isDirectory })).toBeNull()
  expect(await freshFolder({ ...RECORD, deferred: { addDirs: [] } }, deps)).toBeNull()
  expect(await freshFolder({ ...RECORD, deferred: { addDirs: [] }, enteredAt: 1 }, deps)).toBe(folderFor(top, "fixer"))
})
