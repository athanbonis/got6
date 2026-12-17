import { existsSync } from "node:fs"
import { mkdir, writeFile } from "node:fs/promises"
import path from "node:path"
import type { FastifyInstance } from "fastify"
import { afterEach, beforeEach, expect, test, vi } from "vitest"
import { buildApp } from "../../src/server/http/app.js"
import type { EngineSnapshot } from "../../src/server/engine/engine.js"
import { createMemoryFolderAgents } from "../../src/server/worktrees/folderAgents.js"
import { runGit } from "../../src/server/core/git.js"
import { createPoller } from "../../src/server/engine/poller.js"
import { openProfile } from "../../src/server/settings/profile.js"
import { createMemoryRepoRecords, parseRepoFile, type RepoRecords } from "../../src/server/repos/repoRecords.js"
import { REMIND_AFTER_MS } from "../../src/server/repos/repoDuplicates.js"
import { openSpaceHomes } from "../../src/server/spaces/spaceHomes.js"
import { openStore } from "../../src/server/messages/store.js"
import { createMemoryWorktreeRecords } from "../../src/server/worktrees/worktreeRecords.js"
import { fakeEngine } from "./fakes.js"
import { sessionHeaders } from "./session.js"
import { makeTempDir } from "./tempDir.js"

// The duplicate-clone routes through the app, on temp repos. No network, no agent.
vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 })

const KEY = "session-key-123"
const COOKIE = sessionHeaders(KEY)
const SHOP = { id: "w1", label: "shop" }
const DOCS = { id: "w2", label: "docs" }
const URL = "https://github.com/acme/api.git"

let root: string
let keep: string
let dup: string
let app: FastifyInstance
let repos: RepoRecords

async function git(cwd: string, ...args: string[]): Promise<string> {
  const result = await runGit(cwd, ["-c", "user.name=Test", "-c", "user.email=test@example.invalid", "-c", "commit.gpgsign=false", ...args])
  if (result.code !== 0) throw new Error(`git ${args.join(" ")}: ${result.stderr}`)
  return result.stdout
}

async function build(now: () => number = () => 1000): Promise<void> {
  const dir = await makeTempDir("got6-dup-routes-")
  root = path.join(dir, "Got6")
  keep = path.join(root, "acme", "api")
  dup = path.join(root, "projects", "api")
  await mkdir(keep, { recursive: true })
  await git(dir, "init", "-b", "main", keep)
  await writeFile(path.join(keep, "a.txt"), "a")
  await git(keep, "add", "a.txt")
  await git(keep, "commit", "-m", "start")
  await git(keep, "remote", "add", "origin", URL)
  await git(dir, "clone", keep, dup)
  await git(dup, "remote", "set-url", "origin", URL)
  for (const space of [SHOP, DOCS]) {
    await mkdir(path.join(root, "spaces", space.label), { recursive: true })
    await writeFile(path.join(root, "spaces", space.label, "SPACE.md"), `# ${space.label}\n`)
  }
  const store = await openStore(dir)
  const spaceHomes = await openSpaceHomes(dir)
  await spaceHomes.set(SHOP, path.join(root, "spaces", "shop"))
  await spaceHomes.set(DOCS, path.join(root, "spaces", "docs"))
  const file = { repos: [{ id: "r-000000000001", path: keep, github: "acme/api" }, { id: "r-000000000002", path: dup, github: "acme/api" }], spaces: [{ space: "w1", repos: ["r-000000000002"] }, { space: "w2", repos: ["r-000000000001"] }] }
  repos = createMemoryRepoRecords(undefined, parseRepoFile(JSON.stringify(file)))
  const snapshot: EngineSnapshot = { spaces: [SHOP, DOCS], agents: [] }
  const engine = fakeEngine(snapshot)
  const poller = createPoller(engine, store)
  await poller.tick()
  app = buildApp({
    engine,
    store,
    poller,
    spaceHomes,
    profile: await openProfile(dir, { readGitConfig: async () => "", userName: () => "ada" }),
    sessionKey: KEY,
    hookToken: "hook",
    webRoot: null,
    worktrees: createMemoryWorktreeRecords(),
    managed: { root, git: runGit },
    repoRecords: repos,
    folderAgents: createMemoryFolderAgents(),
    fetchClone: async () => "ok" as const,
    now,
  })
}

beforeEach(() => build())
afterEach(async () => {
  await app.close()
})

const get = () => app.inject({ method: "GET", url: "/api/repos/duplicates", headers: COOKIE })
const post = (url: string, payload: unknown) => app.inject({ method: "POST", url, headers: COOKIE, payload: payload as Record<string, unknown> })

test("lists the duplicate with what a merge would do, and the plan changes nothing", async () => {
  const listed = (await get()).json()
  expect(listed.oldCopies).toEqual([])
  expect(listed.groups).toEqual([{ github: "acme/api", keep: { id: "r-000000000001", path: keep }, duplicates: [{ id: "r-000000000002", name: expect.any(String), path: dup, worktrees: 0, ok: true }] }])
  const plan = await post("/api/repos/duplicates/plan", { github: "Acme/API" })
  expect(plan.json().duplicates[0]).toMatchObject({ ok: true })
  expect(repos.all()).toHaveLength(2)
})

test("a blocked duplicate says why", async () => {
  await writeFile(path.join(dup, "a.txt"), "changed")
  const listed = (await get()).json()
  expect(listed.groups[0].duplicates[0]).toMatchObject({ ok: false, why: expect.stringContaining("uncommitted") })
  const merged = (await post("/api/repos/duplicates/merge", { github: "acme/api" })).json()
  expect(merged.blocked).toEqual([{ path: dup, why: expect.stringContaining("uncommitted") }])
  expect(repos.all()).toHaveLength(2)
})

test("merge joins the records, keeps the old copy on disk, and a second merge finds nothing", async () => {
  const merged = await post("/api/repos/duplicates/merge", { github: "acme/api" })
  expect(merged.statusCode).toBe(200)
  expect(merged.json()).toEqual({ kept: keep, moved: [], failed: [], blocked: [] })
  expect(repos.all().map((repo) => repo.id)).toEqual(["r-000000000001"])
  expect(repos.users("r-000000000001").sort()).toEqual(["w1", "w2"])
  expect(existsSync(path.join(dup, ".git"))).toBe(true)
  expect((await post("/api/repos/duplicates/merge", { github: "acme/api" })).statusCode).toBe(404)
  expect((await get()).json().groups).toEqual([])
})

test("the old copy is listed, and dismissing only drops the reminder", async () => {
  await post("/api/repos/duplicates/merge", { github: "acme/api" })
  expect((await get()).json().oldCopies).toEqual([{ path: dup, at: expect.any(Number), remind: false }])
  const gone = await app.inject({ method: "DELETE", url: "/api/repos/old-copies", headers: COOKIE, payload: { path: dup } })
  expect(gone.statusCode).toBe(204)
  expect((await get()).json().oldCopies).toEqual([])
  expect(existsSync(path.join(dup, ".git"))).toBe(true)
})

test("the reminder is due after 7 days", async () => {
  await app.close()
  let clock = 1000
  await build(() => clock)
  await post("/api/repos/duplicates/merge", { github: "acme/api" })
  clock += REMIND_AFTER_MS
  expect((await get()).json().oldCopies[0].remind).toBe(true)
})

test("bad input and no session are refused", async () => {
  expect((await post("/api/repos/duplicates/merge", { github: "--upload-pack=x" })).statusCode).toBe(400)
  expect((await post("/api/repos/duplicates/plan", {})).statusCode).toBe(400)
  expect((await app.inject({ method: "DELETE", url: "/api/repos/old-copies", headers: COOKIE, payload: {} })).statusCode).toBe(400)
  expect((await app.inject({ method: "GET", url: "/api/repos/duplicates" })).statusCode).toBeGreaterThanOrEqual(400)
})
