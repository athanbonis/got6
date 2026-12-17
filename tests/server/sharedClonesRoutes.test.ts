import { existsSync } from "node:fs"
import { mkdir, writeFile } from "node:fs/promises"
import path from "node:path"
import type { FastifyInstance } from "fastify"
import { afterEach, beforeEach, expect, test, vi } from "vitest"
import { buildApp } from "../../src/server/http/app.js"
import type { EngineSnapshot } from "../../src/server/engine/engine.js"
import { createMemoryFolderAgents } from "../../src/server/worktrees/folderAgents.js"
import { runGit, type GitRunner } from "../../src/server/core/git.js"
import { createPoller } from "../../src/server/engine/poller.js"
import { openProfile } from "../../src/server/settings/profile.js"
import { createMemoryRepoRecords, type RepoRecords } from "../../src/server/repos/repoRecords.js"
import { openSpaceHomes, type SpaceHomes } from "../../src/server/spaces/spaceHomes.js"
import { openStore } from "../../src/server/messages/store.js"
import { createMemoryWorktreeRecords } from "../../src/server/worktrees/worktreeRecords.js"
import { fakeEngine } from "./fakes.js"
import { sessionHeaders, TEST_HOST } from "./session.js"
import { makeTempDir } from "./tempDir.js"

// Shared clones through the app: add the same GitHub repo to two spaces. A fake `git clone` makes a temp repo; no network.
vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 })

const KEY = "session-key-123"
const COOKIE = sessionHeaders(KEY)
const SHOP = { id: "w1", label: "shop" }
const DOCS = { id: "w2", label: "docs" }

let dir: string
let root: string
let app: FastifyInstance
let spaceHomes: SpaceHomes
let repos: RepoRecords
let cloneCalls: string[][]
let fetchCalls: string[]
let fetchOk: boolean
let fetchAuth = false

async function git(cwd: string, ...args: string[]): Promise<string> {
  const result = await runGit(cwd, ["-c", "user.name=Test", "-c", "user.email=test@example.invalid", "-c", "commit.gpgsign=false", ...args])
  if (result.code !== 0) throw new Error(`git ${args.join(" ")}: ${result.stderr}`)
  return result.stdout
}

async function makeClone(folder: string, remote: string): Promise<void> {
  await mkdir(folder, { recursive: true })
  await git(path.dirname(folder), "init", "-b", "main", folder)
  await writeFile(path.join(folder, "a.txt"), "a")
  await git(folder, "add", "a.txt")
  await git(folder, "commit", "-m", "start")
  await git(folder, "remote", "add", "origin", remote)
}

// Counts clones and answers one by making a temp repo with the right origin; everything else is real git.
const fakeGit: GitRunner = async (cwd, args) => {
  if (args[0] !== "clone") return runGit(cwd, args)
  cloneCalls.push(args)
  const staging = args.at(-1) ?? ""
  const url = args.at(-2) ?? ""
  await makeClone(staging, url)
  return { code: 0, stdout: "", stderr: "" }
}

beforeEach(async () => {
  dir = await makeTempDir("got6-shared-clones-")
  root = path.join(dir, "Got6")
  cloneCalls = []
  fetchCalls = []
  fetchOk = true
  fetchAuth = false
  for (const space of [SHOP, DOCS]) {
    await mkdir(path.join(root, "spaces", space.label), { recursive: true })
    await writeFile(path.join(root, "spaces", space.label, "SPACE.md"), `# ${space.label}\n`)
  }
  const store = await openStore(dir)
  spaceHomes = await openSpaceHomes(dir)
  await spaceHomes.set(SHOP, path.join(root, "spaces", "shop"))
  await spaceHomes.set(DOCS, path.join(root, "spaces", "docs"))
  repos = createMemoryRepoRecords()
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
    managed: { root, git: fakeGit },
    repoRecords: repos,
    folderAgents: createMemoryFolderAgents(),
    fetchClone: async (folder) => {
      fetchCalls.push(folder)
      return fetchAuth ? "auth" : fetchOk ? "ok" : "failed"
    },
  })
})
afterEach(async () => {
  await app.close()
})

const attach = (space: string, repo: string) => app.inject({ method: "POST", url: `/api/spaces/${space}/repos`, headers: COOKIE, payload: { repo } })
const preview = (space: string, repo: string) => app.inject({ method: "POST", url: `/api/spaces/${space}/repos/preview`, headers: COOKIE, payload: { repo } })
const listed = async (space: string) => (await app.inject({ method: "GET", url: `/api/spaces/${space}/repos`, headers: COOKIE })).json()

test("the first space clones once; the second attaches to the same clone with no clone call", async () => {
  expect((await preview("w1", "acme/api")).json()).toEqual({ kind: "first_time" })
  const first = await attach("w1", "acme/api")
  expect(first.statusCode).toBe(201)
  expect(cloneCalls).toHaveLength(1)
  const cloned = path.join(root, "acme", "api")
  expect(first.json()).toMatchObject({ path: cloned, github: "acme/api", sharedWith: 0 })

  expect((await preview("w2", "ACME/api")).json()).toEqual({ kind: "shared", path: cloned, others: 1 })
  const second = await attach("w2", "ACME/api")
  expect(second.statusCode).toBe(201)
  expect(cloneCalls).toHaveLength(1)
  expect(second.json()).toMatchObject({ id: first.json().id, path: cloned, sharedWith: 1 })
  expect(repos.all()).toHaveLength(1)
  expect(repos.users(first.json().id)).toEqual(["w1", "w2"])
  expect((await listed("w1")).repos[0]).toMatchObject({ sharedWith: 1 })
})

test("trust is per space: attaching in one never changes another", async () => {
  await attach("w1", "acme/api")
  await spaceHomes.setTrusted(SHOP, true)
  expect(spaceHomes.trusted(SHOP)).toBe(true)
  await attach("w2", "acme/api")
  expect(spaceHomes.trusted(SHOP)).toBe(true)
  expect(spaceHomes.trusted(DOCS)).toBe(false)
})

test("attaching a shared clone fetches once when it is stale, and the fetch button shares one fetch", async () => {
  const first = (await attach("w1", "acme/api")).json()
  expect(fetchCalls).toEqual([])
  await attach("w2", "acme/api")
  // Never fetched, so it is stale: one fetch, recorded.
  expect(fetchCalls).toEqual([path.join(root, "acme", "api")])
  expect(repos.get(first.id)?.fetchedAt).toBeTypeOf("number")
  const third = await app.inject({ method: "POST", url: `/api/repos/${first.id}/fetch`, headers: COOKIE })
  expect(third.json()).toMatchObject({ ok: true })
  expect(fetchCalls).toHaveLength(2)
})

test("a failed fetch is an answer, not an error, and attach still works", async () => {
  const first = (await attach("w1", "acme/api")).json()
  fetchOk = false
  const failed = await app.inject({ method: "POST", url: `/api/repos/${first.id}/fetch`, headers: COOKIE })
  expect(failed.statusCode).toBe(200)
  expect(failed.json().ok).toBe(false)
  expect((await attach("w2", "acme/api")).statusCode).toBe(201)
  expect((await app.inject({ method: "POST", url: "/api/repos/r-000000000000/fetch", headers: COOKIE })).statusCode).toBe(404)
})

test("a fetch refused for sign-in marks the repo in every space that uses it, until a fetch works", async () => {
  const first = (await attach("w1", "acme/api")).json()
  await attach("w2", "acme/api")
  expect((await listed("w1")).repos[0].needsSignIn).toBeUndefined()
  fetchAuth = true
  expect((await app.inject({ method: "POST", url: `/api/repos/${first.id}/fetch`, headers: COOKIE })).json().ok).toBe(false)
  expect((await listed("w1")).repos[0]).toMatchObject({ needsSignIn: true })
  expect((await listed("w2")).repos[0]).toMatchObject({ needsSignIn: true })
  fetchAuth = false
  fetchOk = false
  await app.inject({ method: "POST", url: `/api/repos/${first.id}/fetch`, headers: COOKIE })
  expect((await listed("w1")).repos[0]).toMatchObject({ needsSignIn: true })
  fetchOk = true
  await app.inject({ method: "POST", url: `/api/repos/${first.id}/fetch`, headers: COOKIE })
  expect((await listed("w1")).repos[0].needsSignIn).toBeUndefined()
})

test("detaching one space keeps the clone and the other space's attachment", async () => {
  const first = (await attach("w1", "acme/api")).json()
  await attach("w2", "acme/api")
  expect((await app.inject({ method: "DELETE", url: `/api/spaces/w1/repos/${first.id}`, headers: COOKIE, payload: {} })).statusCode).toBe(204)
  expect(existsSync(path.join(root, "acme", "api", ".git"))).toBe(true)
  expect((await listed("w2")).repos).toHaveLength(1)
  expect((await listed("w2")).repos[0].sharedWith).toBe(0)
})

test("a folder with another remote is refused, in the preview and on attach", async () => {
  await makeClone(path.join(root, "acme", "other"), "https://github.com/someone/else.git")
  expect((await preview("w1", "acme/other")).json()).toEqual({ kind: "other_remote" })
  expect((await attach("w1", "acme/other")).statusCode).toBe(409)
  expect(cloneCalls).toHaveLength(0)
})

test("an existing clone in the folder with no record is ready in seconds", async () => {
  await makeClone(path.join(root, "acme", "web"), "git@github.com:acme/web.git")
  expect((await preview("w1", "acme/web")).json()).toEqual({ kind: "shared", path: path.join(root, "acme", "web"), others: 0 })
  expect((await attach("w1", "acme/web")).statusCode).toBe(201)
  expect(cloneCalls).toHaveLength(0)
})

test("the preview needs a real space and a GitHub repo", async () => {
  expect((await preview("nope", "acme/api")).statusCode).toBe(404)
  expect((await preview("w1", "--upload-pack=x")).statusCode).toBe(400)
})

test("a space's branch prefix is set, checked and unique among spaces", async () => {
  const put = (space: string, prefix: string) => app.inject({ method: "PUT", url: `/api/spaces/${space}/branch-prefix`, headers: COOKIE, payload: { prefix } })
  expect((await put("w1", "Billing")).json()).toEqual({ prefix: "billing" })
  expect((await put("w2", "billing")).statusCode).toBe(409)
  expect((await put("w2", "a/b")).statusCode).toBe(400)
  expect((await put("w1", "billing")).statusCode).toBe(200)
  expect((await listed("w1")).prefix).toBe("billing")
  expect((await listed("w2")).prefix).toBeNull()
})

test("headers are the owner's: no session, no access", async () => {
  const res = await app.inject({ method: "POST", url: "/api/spaces/w1/repos/preview", headers: { host: TEST_HOST }, payload: { repo: "acme/api" } })
  expect(res.statusCode).toBeGreaterThanOrEqual(400)
})
