import { existsSync } from "node:fs"
import { mkdir, rm, symlink, writeFile } from "node:fs/promises"
import path from "node:path"
import type { FastifyInstance } from "fastify"
import { afterEach, beforeEach, expect, test, vi } from "vitest"
import { buildApp } from "../../src/server/http/app.js"
import { createMemoryFolderAgents } from "../../src/server/worktrees/folderAgents.js"
import { runGit } from "../../src/server/core/git.js"
import { createPoller } from "../../src/server/engine/poller.js"
import { openProfile } from "../../src/server/settings/profile.js"
import { createMemoryRepoRecords, parseRepoFile, type RepoRecords } from "../../src/server/repos/repoRecords.js"
import { openSpaceHomes } from "../../src/server/spaces/spaceHomes.js"
import { openStore } from "../../src/server/messages/store.js"
import { createMemoryWorktreeRecords } from "../../src/server/worktrees/worktreeRecords.js"
import { fakeEngine, type FakeEngine } from "./fakes.js"
import { sessionHeaders } from "./session.js"
import { makeTempDir } from "./tempDir.js"

// Clone list, health check and Remove clone through the app, on temp repos. No network, no agent.
vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 })

const KEY = "session-key-123"
const COOKIE = sessionHeaders(KEY)
const SHOP = { id: "w1", label: "shop" }
const URL = "https://github.com/acme/api.git"
const ID = "r-000000000001"
const OUTSIDE_ID = "r-000000000002"
const LINK_ID = "r-000000000003"

let dir: string
let root: string
let clone: string
let outside: string
let link: string
let app: FastifyInstance
let engine: FakeEngine
let repos: RepoRecords

async function git(cwd: string, ...args: string[]): Promise<string> {
  const result = await runGit(cwd, ["-c", "user.name=Test", "-c", "user.email=test@example.invalid", "-c", "commit.gpgsign=false", ...args])
  if (result.code !== 0) throw new Error(`git ${args.join(" ")}: ${result.stderr}`)
  return result.stdout
}

async function makeRepo(folder: string): Promise<void> {
  const upstream = `${folder}-upstream`
  await mkdir(upstream, { recursive: true })
  await git(upstream, "init", "-b", "main")
  await writeFile(path.join(upstream, "a.txt"), "a")
  await git(upstream, "add", "a.txt")
  await git(upstream, "commit", "-m", "start")
  await mkdir(path.dirname(folder), { recursive: true })
  await git(dir, "clone", upstream, folder)
  await git(folder, "remote", "set-url", "origin", URL)
}

beforeEach(async () => {
  dir = await makeTempDir("got6-clone-remove-")
  root = path.join(dir, "Got6")
  clone = path.join(root, "acme", "api")
  outside = path.join(dir, "elsewhere", "api")
  link = path.join(root, "acme", "linked")
  await makeRepo(clone)
  await makeRepo(outside)
  await symlink(outside, link, "junction")
  const store = await openStore(dir)
  const spaceHomes = await openSpaceHomes(dir)
  await mkdir(path.join(root, "spaces", "shop"), { recursive: true })
  await writeFile(path.join(root, "spaces", "shop", "SPACE.md"), "# shop\n")
  await spaceHomes.set(SHOP, path.join(root, "spaces", "shop"))
  const file = {
    repos: [
      { id: ID, path: clone, github: "acme/api" },
      { id: OUTSIDE_ID, path: outside, github: "acme/api2" },
      { id: LINK_ID, path: link, github: "acme/linked" },
    ],
    spaces: [],
  }
  repos = createMemoryRepoRecords(undefined, parseRepoFile(JSON.stringify(file)))
  engine = fakeEngine({ spaces: [SHOP], agents: [] })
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
  })
})

afterEach(async () => {
  await app.close()
})

const request = (method: "GET" | "DELETE", url: string) => app.inject({ method, url, headers: COOKIE })
const remove = (id: string) => request("DELETE", `/api/repos/${id}/clone`)

test("lists the clones with how many spaces use each", async () => {
  await repos.attach("w1", ID)
  const listed = await request("GET", "/api/repos/clones")
  expect(listed.statusCode).toBe(200)
  expect(listed.json().clones[0]).toEqual({ id: ID, name: "api", github: "acme/api", path: clone, spaces: 1 })
})

test("health: a clean clone, then dirty work", async () => {
  expect((await request("GET", `/api/repos/${ID}/health`)).json()).toEqual({ folderExists: true, isRepo: true, origin: "acme/api", originMatches: true, fetchedAt: null, uncommitted: 0, unpushed: 0, stashes: 0, worktrees: 0, readFailed: false })
  await writeFile(path.join(clone, "a.txt"), "changed")
  expect((await request("GET", `/api/repos/${ID}/health`)).json().uncommitted).toBe(1)
})

test("health: unknown id is 404", async () => {
  expect((await request("GET", "/api/repos/r-ffffffffffff/health")).statusCode).toBe(404)
})

test("remove: deletes the folder and the record", async () => {
  const done = await remove(ID)
  expect(done.statusCode).toBe(204)
  expect(existsSync(clone)).toBe(false)
  expect(repos.get(ID)).toBeNull()
})

test("remove: the lead's calls are refused and the clone kept", async () => {
  const done = await app.inject({ method: "DELETE", url: `/api/repos/${ID}/clone`, headers: { ...COOKIE, "x-got6-lead": "1" } })
  expect(done.statusCode).toBe(403)
  expect(existsSync(clone)).toBe(true)
})

test("remove: refused while a space uses it", async () => {
  await repos.attach("w1", ID)
  const done = await remove(ID)
  expect(done.statusCode).toBe(409)
  expect(done.json()).toMatchObject({ error: "in_use", why: ["1 space uses it"] })
  expect(existsSync(clone)).toBe(true)
})

test("remove: refused while an agent runs in it", async () => {
  engine.snap = { spaces: [SHOP], agents: [{ paneId: "w1:p1", tabId: "w1:t1", workspaceId: "w1", name: "alpha", agentType: "claude", status: "idle", sessionId: "s-1", cwd: path.join(clone, "sub") }] }
  const done = await remove(ID)
  expect(done.statusCode).toBe(409)
  expect(done.json()).toMatchObject({ error: "in_use", why: ["1 agent is running in it"] })
  expect(existsSync(clone)).toBe(true)
})

test("remove: refused with uncommitted, unpushed or stashed work, and says which", async () => {
  await writeFile(path.join(clone, "a.txt"), "changed")
  const dirty = await remove(ID)
  expect(dirty.statusCode).toBe(409)
  expect(dirty.json()).toMatchObject({ error: "has_work", why: ["1 uncommitted change"] })
  await git(clone, "commit", "-am", "local")
  await writeFile(path.join(clone, "a.txt"), "again")
  await git(clone, "stash")
  expect((await remove(ID)).json().why).toEqual(["1 unpushed commit", "1 stash"])
  expect(existsSync(clone)).toBe(true)
})

test("remove: a folder outside the clones folder is refused and kept", async () => {
  const done = await remove(OUTSIDE_ID)
  expect(done.statusCode).toBe(409)
  expect(done.json().error).toBe("outside")
  expect(existsSync(outside)).toBe(true)
})

test("remove: a link inside the clones folder is refused and its target kept", async () => {
  const done = await remove(LINK_ID)
  expect(done.statusCode).toBe(409)
  expect(done.json().error).toBe("outside")
  expect(existsSync(path.join(outside, ".git"))).toBe(true)
})

test("remove: a clone already gone from disk only loses its record", async () => {
  await rm(clone, { recursive: true, force: true })
  expect((await remove(ID)).statusCode).toBe(204)
  expect(repos.get(ID)).toBeNull()
})

test("remove: unknown id is 404 and no session is refused", async () => {
  expect((await remove("r-ffffffffffff")).statusCode).toBe(404)
  expect((await app.inject({ method: "DELETE", url: `/api/repos/${ID}/clone` })).statusCode).toBeGreaterThanOrEqual(400)
})
