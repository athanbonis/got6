import { mkdtemp, rm } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import type { FastifyInstance } from "fastify"
import { afterEach, beforeEach, expect, test } from "vitest"
import { buildApp } from "../../src/server/http/app.js"
import { createMemoryFirstRun, type FirstRunStore } from "../../src/server/settings/firstRunStore.js"
import { createPoller } from "../../src/server/engine/poller.js"
import { LEAD_HEADER } from "../../src/server/core/leadHeader.js"
import { openProfile, type Profile } from "../../src/server/settings/profile.js"
import { openSpaceHomes, type SpaceHomes } from "../../src/server/spaces/spaceHomes.js"
import type { SetupDeps } from "../../src/server/settings/setupRoutes.js"
import { openStore } from "../../src/server/messages/store.js"
import { CHECK_IDS, FLOW_VERSION, setupCheck, type HooksState, type SetupCheck } from "../../src/shared/firstRun.js"
import { searchingSources, snapshotFrom } from "../../src/shared/foundSnapshot.js"
import type { FoundProject } from "../../src/shared/foundProjects.js"
import { SIGNED_OUT_STATUS } from "../../src/shared/signedOut.js"
import { fakeEngine, type FakeEngine } from "./fakes.js"
import { pageHeaders, sessionHeaders } from "./session.js"

const KEY = "session-key-123"
const COOKIE = sessionHeaders(KEY)

let dir: string
let app: FastifyInstance
let engine: FakeEngine
let spaceHomes: SpaceHomes
let profile: Profile
let firstRun: FirstRunStore
let hooksState: HooksState
let hooksApplied: number
let checksRun: number
let accountsAsked: number
let projectHomes: (readonly string[])[]

const OK_CHECK: SetupCheck = setupCheck("git", "ready", "git found.")

async function build(): Promise<void> {
  const store = await openStore(dir)
  const poller = createPoller(engine, store)
  await poller.tick()
  const setup: SetupDeps = {
    firstRun,
    check: async (id, want) => {
      checksRun++
      if (want.account) accountsAsked++
      return { ...OK_CHECK, id }
    },
    hooks: {
      state: async () => ({ state: hooksState, items: hooksState === "found" ? ["Stop hook", "status line"] : [] }),
      apply: async () => {
        hooksApplied++
        hooksState = "clean"
        return ["Removed old Got6 entries."]
      },
    },
  }
  const shop: FoundProject = { name: "shop", repo: "acme/shop", folder: "/work/shop", lastUsed: 1, seen: [{ agent: "Claude Code", lastUsed: 1 }], notes: [], state: "new", source: "history", place: null, chips: [], fold: null }
  setup.projects = async function* (homes) {
    projectHomes.push(homes)
    yield { sources: { ...searchingSources(), herdr: { kind: "not_running" } }, projects: [], notes: [], done: false }
    yield { sources: { ...searchingSources(), herdr: { kind: "not_running" }, history: { kind: "found", count: 1 } }, projects: [shop], notes: ["Orca is installed but did not answer."], done: true }
  }
  setup.folder = async (input, homes) => {
    projectHomes.push(homes)
    return input === "~/Work/shop" ? { ok: true, project: shop } : { ok: false, error: "not_a_repo" }
  }
  app = buildApp({ engine, store, poller, spaceHomes, profile, sessionKey: KEY, hookToken: "hook", webRoot: null, setup })
}

beforeEach(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), "got6-setup-routes-"))
  hooksState = "found"
  hooksApplied = 0
  checksRun = 0
  accountsAsked = 0
  projectHomes = []
  spaceHomes = await openSpaceHomes(dir)
  profile = await openProfile(dir, { readGitConfig: async () => "", userName: () => "ada" })
  firstRun = createMemoryFirstRun()
  engine = fakeEngine({ spaces: [{ id: "pw-1", label: "Known" }], agents: [] })
  await build()
})
afterEach(async () => {
  await app.close()
  await rm(dir, { recursive: true, force: true })
})

const get = (url: string, headers = COOKIE) => app.inject({ method: "GET", url, headers })
const post = (url: string, payload: Record<string, unknown>, headers = COOKIE) => app.inject({ method: "POST", url, headers, payload })
const put = (url: string, payload: Record<string, unknown>, headers = COOKIE) => app.inject({ method: "PUT", url, headers, payload })

test("every setup route needs the session", async () => {
  for (const url of ["/api/setup", "/api/setup/checks", "/api/setup/checks/gh", "/api/setup/hooks", "/api/setup/projects"]) {
    expect((await get(url, pageHeaders())).statusCode).toBe(SIGNED_OUT_STATUS)
  }
  expect((await put("/api/setup/progress", { step: "checks", outcome: "done" }, pageHeaders())).statusCode).toBe(SIGNED_OUT_STATUS)
  expect((await post("/api/setup/hooks", { confirm: true }, pageHeaders())).statusCode).toBe(SIGNED_OUT_STATUS)
  expect(hooksApplied).toBe(0)
  expect(checksRun).toBe(0)
  expect(projectHomes).toEqual([])
})

test("your projects: the found list, asked with every space's home; nothing is made", async () => {
  const res = await get("/api/setup/projects")
  expect(res.statusCode).toBe(200)
  expect(res.headers["content-type"]).toContain("application/x-ndjson")
  const lines = res.body.trim().split("\n").map((line) => snapshotFrom(line))
  expect(lines.map((line) => line?.done)).toEqual([false, true])
  expect(lines[0]?.sources.herdr).toEqual({ kind: "not_running" })
  expect(lines[1]).toMatchObject({ projects: [expect.objectContaining({ name: "shop", repo: "acme/shop", state: "new" })], notes: ["Orca is installed but did not answer."] })
  expect(projectHomes).toEqual([[]])
  expect(engine.workspaceCreates).toEqual([])
})

test("the engine choice and the import are gone", async () => {
  expect((await get("/api/setup/engine")).statusCode).toBe(404)
  expect((await get("/api/setup/import")).statusCode).toBe(404)
  expect((await post("/api/setup/import/h1", { label: "shop", folder: null })).statusCode).toBe(404)
  expect(engine.workspaceCreates).toEqual([])
})

test("setup shows on a fresh desk, saves each step's outcome and stops once finished", async () => {
  engine.snap = { spaces: [], agents: [] }
  await app.close()
  await build()
  expect((await get("/api/setup")).json()).toEqual({ show: true, progress: { steps: {}, finished: false } })
  const saved = await put("/api/setup/progress", { step: "checks", outcome: "done" })
  expect(saved.json()).toEqual({ steps: { checks: "done" }, finished: false })
  await put("/api/setup/progress", { step: "hooks", outcome: "skipped" })
  expect(firstRun.progress()).toEqual({ steps: { checks: "done", hooks: "skipped" }, finished: false })
  expect((await put("/api/setup/progress", { step: "nope", outcome: "done" })).statusCode).toBe(400)
  expect((await put("/api/setup/progress", { step: "engine", outcome: "done" })).statusCode).toBe(400)
  expect((await put("/api/setup/progress", { step: "you", outcome: "later" })).statusCode).toBe(400)
  await put("/api/setup/progress", { finished: true })
  expect((await get("/api/setup")).json()).toMatchObject({ show: false, progress: { finished: true, version: FLOW_VERSION } })
})

test("Skip setup marks the open steps skipped, finishes, and remembers it was skipped", async () => {
  engine.snap = { spaces: [], agents: [] }
  await app.close()
  await build()
  await put("/api/setup/progress", { step: "checks", outcome: "done" })
  const res = await put("/api/setup/progress", { skipAll: true, shown: ["checks", "you", "look", "bogus"] })
  expect(res.json()).toEqual({ steps: { checks: "done", you: "skipped", look: "skipped" }, finished: true, version: FLOW_VERSION, skippedAll: true })
  expect((await get("/api/setup")).json()).toMatchObject({ show: false })
  await put("/api/setup/progress", { finished: true })
  expect(firstRun.progress().skippedAll).toBeUndefined()
})

test("finishing new steps on a skipped desk keeps the skip, so checks stay quiet", async () => {
  await firstRun.save({ steps: { checks: "skipped", you: "skipped", look: "skipped", extras: "skipped" }, finished: true, version: 2, skippedAll: true })
  expect((await get("/api/setup")).json()).toMatchObject({ show: true })
  await put("/api/setup/progress", { step: "projects", outcome: "done" })
  await put("/api/setup/progress", { finished: true })
  expect(firstRun.progress()).toMatchObject({ finished: true, version: FLOW_VERSION, skippedAll: true })
  expect((await get("/api/setup")).json()).toMatchObject({ show: false })
})

test("a desk that finished before the look and extras steps is shown only those", async () => {
  await firstRun.save({ steps: { checks: "done" }, finished: true })
  expect((await get("/api/setup")).json()).toMatchObject({ show: true })
})

test("Skip setup on a dialog showing only new steps saves the new version, so it stays closed", async () => {
  await firstRun.save({ steps: { checks: "done", you: "done", look: "done", extras: "done" }, finished: true, version: 2 })
  expect((await get("/api/setup")).json()).toMatchObject({ show: true })
  await put("/api/setup/progress", { skipAll: true, shown: ["projects"] })
  expect((await get("/api/setup")).json()).toMatchObject({ show: false, progress: { version: FLOW_VERSION, skippedAll: true, steps: { projects: "skipped" } } })
})

test("closing an auto-opened dialog skips only the shown new steps and keeps checks as they were", async () => {
  await firstRun.save({ steps: { checks: "done" }, finished: true, version: 2 })
  const res = await put("/api/setup/progress", { skipNew: true, shown: ["projects", "bogus"] })
  expect(res.json()).toEqual({ steps: { checks: "done", projects: "skipped" }, finished: true, version: FLOW_VERSION })
  expect((await get("/api/setup")).json()).toMatchObject({ show: false })
})

test("a desk with spaces does not open setup by itself", async () => {
  expect((await get("/api/setup")).json()).toMatchObject({ show: false })
})

test("checks come back as a list, or one at a time by id", async () => {
  expect((await get("/api/setup/checks")).json()).toEqual({ checks: CHECK_IDS.map((id) => ({ ...OK_CHECK, id })) })
  checksRun = 0
  expect((await get("/api/setup/checks/gh")).json()).toEqual({ ...OK_CHECK, id: "gh" })
  expect(checksRun).toBe(1)
  for (const old of ["other", "herdr", "tmux", "orca"]) expect((await get(`/api/setup/checks/${old}`)).statusCode).toBe(404)
  expect(checksRun).toBe(1)
})

test("old entries are listed, and removed only on an explicit confirm, through the same code as got6 setup", async () => {
  expect((await get("/api/setup/hooks")).json()).toEqual({ state: "found", items: ["Stop hook", "status line"] })
  expect((await post("/api/setup/hooks", {})).statusCode).toBe(400)
  expect((await post("/api/setup/hooks", { confirm: "yes" })).statusCode).toBe(400)
  expect(hooksApplied).toBe(0)
  const res = await post("/api/setup/hooks", { confirm: true })
  expect(res.statusCode).toBe(200)
  expect(res.json()).toEqual({ state: "clean", items: [], lines: ["Removed old Got6 entries."] })
  expect(hooksApplied).toBe(1)
})

test("the lead gets the checks without who is signed in, and it is not asked for", async () => {
  const lead = await app.inject({ method: "GET", url: "/api/setup/checks", headers: { ...COOKIE, [LEAD_HEADER]: "1" } })
  expect(lead.statusCode).toBe(200)
  expect(accountsAsked).toBe(0)
  await get("/api/setup/checks/gh")
  expect(accountsAsked).toBe(1)
})

test("add a folder: a read-only check answers the row, or the reason; nothing is made", async () => {
  const post = (path: string) => app.inject({ method: "POST", url: "/api/setup/folder-check", headers: COOKIE, payload: { path } })
  const ok = await post("~/Work/shop")
  expect([ok.statusCode, ok.json().project.name]).toEqual([200, "shop"])
  const refused = await post("/x")
  expect([refused.statusCode, refused.json()]).toEqual([400, { error: "not_a_repo" }])
  expect(engine.workspaceCreates).toEqual([])
})
