import { existsSync } from "node:fs"
import { mkdir, rm, writeFile } from "node:fs/promises"
import path from "node:path"
import type { FastifyInstance } from "fastify"
import { afterEach, beforeEach, expect, test, vi } from "vitest"
import { buildApp } from "../../src/server/http/app.js"
import { runGit } from "../../src/server/core/git.js"
import { createPoller } from "../../src/server/engine/poller.js"
import { openProfile } from "../../src/server/settings/profile.js"
import { NO_NESTED_CLONES } from "../../src/server/spaces/spaceContext.js"
import { openSpaceHomes, type SpaceHomes } from "../../src/server/spaces/spaceHomes.js"
import { openStore, type Store } from "../../src/server/messages/store.js"
import { createMemoryWorktreeRecords, type WorktreeRecords } from "../../src/server/worktrees/worktreeRecords.js"
import { fakeEngine, type FakeEngine } from "./fakes.js"
import { sessionHeaders } from "./session.js"
import { makeTempDir } from "./tempDir.js"

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 })

// Temp repos and a fake engine only; the temp folder is resolved to its long real path.
const KEY = "session-key-0123456789"
const COOKIE = sessionHeaders(KEY)
const SPACE = { id: "w1", label: "alpha" }

let dir: string
let home: string
let api: string
let store: Store
let engine: FakeEngine
let homes: SpaceHomes
let records: WorktreeRecords
let app: FastifyInstance
let poller: ReturnType<typeof createPoller>

async function git(cwd: string, ...args: string[]): Promise<string> {
  const result = await runGit(cwd, ["-c", "user.name=Test", "-c", "user.email=test@example.invalid", "-c", "commit.gpgsign=false", ...args])
  if (result.code !== 0) throw new Error(`git ${args.join(" ")}: ${result.stderr}`)
  return result.stdout
}

async function repo(name: string): Promise<string> {
  const folder = path.join(dir, name)
  await git(dir, "init", "-b", "main", folder)
  await writeFile(path.join(folder, "README"), name)
  await git(folder, "add", "README")
  await git(folder, "commit", "-m", "init")
  return folder
}

beforeEach(async () => {
  dir = await makeTempDir("got6-extra-routes-")
  home = await repo("home")
  api = await repo("api")
  store = await openStore(dir)
  engine = fakeEngine()
  engine.readyOnStart = true
  poller = createPoller(engine, store)
  await poller.tick()
  homes = await openSpaceHomes(dir)
  await homes.set(SPACE, home)
  records = createMemoryWorktreeRecords()
  app = buildApp({
    engine,
    store,
    poller,
    spaceHomes: homes,
    profile: await openProfile(dir, { readGitConfig: async () => "", userName: () => "ada" }),
    sessionKey: KEY,
    hookToken: "hook",
    webRoot: null,
    worktrees: records,
    runSetup: async () => ({ code: 0, timedOut: false, ms: 1, tail: "" }),
  })
})
afterEach(async () => {
  await app.close()
  await rm(dir, { recursive: true, force: true })
})

const save = (repos: unknown[]) => app.inject({ method: "PUT", url: "/api/spaces/w1/extra-repos", headers: COOKIE, payload: { repos } })
const start = (worktree = true) => app.inject({ method: "POST", url: "/api/spaces/w1/agents", headers: COOKIE, payload: { name: "fixer", kind: "claude", cwd: home, worktree } })
const notes = () => store.notes().map((note) => note.text)
const apiTree = () => path.join(api, ".claude", "worktrees", "fixer")

test("the Settings tab reads and saves the list; each folder is checked on disk", async () => {
  expect((await app.inject({ method: "GET", url: "/api/spaces/w1/extra-repos", headers: COOKIE })).json()).toEqual({ repos: [] })
  expect((await save([api])).statusCode).toBe(204)
  expect((await app.inject({ method: "GET", url: "/api/spaces/w1/extra-repos", headers: COOKIE })).json()).toEqual({ repos: [api] })
  const plain = path.join(dir, "plain")
  await mkdir(plain)
  expect((await save([api, plain])).json()).toEqual({ error: "not_a_repo", index: 1 })
  expect((await save([home])).json()).toEqual({ error: "same_repo", index: 0 })
  expect((await save([path.join(dir, "gone")])).json()).toEqual({ error: "missing", index: 0 })
  expect((await save(["relative"])).json()).toEqual({ error: "bad_path", index: 0 })
  expect((await app.inject({ method: "PUT", url: "/api/spaces/w1/extra-repos", payload: { repos: [] } })).statusCode).toBe(403)
  expect(homes.extraRepos(SPACE)).toEqual([api])
})

test("Got6 makes a worktree in each extra repo, the agent gets --add-dir, and its first message names them", async () => {
  await save([api])
  expect((await start()).statusCode).toBe(201)
  expect(engine.starts[0][3]).toEqual(["--add-dir", apiTree()])
  expect((await git(apiTree(), "branch", "--show-current")).trim()).toBe("worktree-fixer")
  expect(records.find({ paneId: "w1:p9", name: "fixer" })).toMatchObject({ repo: home, branch: "worktree-fixer", extras: [{ repo: api, folder: apiTree(), base: "main" }] })

  engine.snap?.agents.push({ paneId: "w1:p9", tabId: "w1:t9", workspaceId: "w1", name: "fixer", agentType: "claude", status: "idle", sessionId: "s-9", cwd: home })
  await poller.tick()
  expect((await app.inject({ method: "POST", url: "/api/messages", headers: COOKIE, payload: { paneId: "w1:p9", text: "hello" } })).statusCode).toBe(200)
  expect(engine.prompts[0][1]).toContain(`Other repos for this task, each in its own worktree on branch worktree-fixer:\n- ${apiTree()} (from ${api})`)
  expect(engine.prompts[0][1]).toContain(NO_NESTED_CLONES)

  const state = (await app.inject({ method: "GET", url: "/api/state", headers: COOKIE })).json()
  expect(state.spaces.find((space: { id: string }) => space.id === "w1").extraRepos).toEqual([api])
  const agent = state.agents.find((candidate: { paneId: string }) => candidate.paneId === "w1:p9")
  expect(agent.extraWorktrees).toEqual([{ repo: api, folder: apiTree(), branch: "worktree-fixer", reused: false }])
  expect(agent.skippedRepos).toBeUndefined()
})

test("an existing branch is reused; one already checked out is skipped with a note; the agent still starts", async () => {
  const web = await repo("web")
  await save([web, api])
  await git(web, "worktree", "add", "-b", "worktree-fixer", path.join(dir, "web-elsewhere"))
  await git(api, "branch", "worktree-fixer")
  expect((await start()).statusCode).toBe(201)
  expect(engine.starts[0][3]).toEqual(["--add-dir", apiTree()])
  expect(records.find({ paneId: "w1:p9", name: "fixer" })).toMatchObject({
    extras: [{ repo: api, folder: apiTree(), base: null, reused: true }],
    skipped: [{ repo: web, reason: "branch worktree-fixer is already checked out in another worktree" }],
  })
  expect(notes()).toContain(`Could not make a worktree in ${web}: branch worktree-fixer is already checked out in another worktree. The agent started without it.`)
})

test("no extra worktrees for an agent without its own worktree", async () => {
  await save([api])
  expect((await start(false)).statusCode).toBe(201)
  expect(engine.starts[0]).toHaveLength(3)
  expect(existsSync(apiTree())).toBe(false)
})

test("Got6's own engine making the worktree: extras are made too; a failed start takes them away", async () => {
  engine.readyOnStart = false
  await homes.setSetupCommand(SPACE, "pnpm install")
  await save([api])
  engine.startResult = { ok: false, detail: "no" }
  expect((await start()).statusCode).toBe(502)
  expect(engine.starts[0][3]).toEqual(["--add-dir", apiTree()])
  expect(existsSync(apiTree())).toBe(false)
  expect((await runGit(api, ["rev-parse", "--verify", "--quiet", "refs/heads/worktree-fixer"])).code).not.toBe(0)
})

test("New repo in a repo space: git init and an empty commit in Got6's folder, added to Extra repos", async () => {
  await app.close()
  const root = path.join(dir, "managed")
  await mkdir(root)
  app = buildApp({
    engine,
    store,
    poller,
    spaceHomes: homes,
    profile: await openProfile(dir, { readGitConfig: async () => "", userName: () => "ada" }),
    sessionKey: KEY,
    hookToken: "hook",
    webRoot: null,
    worktrees: records,
    managed: { root, git: runGit },
    runSetup: async () => ({ code: 0, timedOut: false, ms: 1, tail: "" }),
  })
  const create = (name: string) => app.inject({ method: "POST", url: "/api/spaces/w1/extra-repos/new", headers: COOKIE, payload: { name } })
  const made = path.join(root, "repos", "billing-api")
  const first = await create("Billing API")
  expect(first.statusCode).toBe(201)
  expect(first.json()).toEqual({ path: made })
  expect(homes.extraRepos(SPACE)).toEqual([made])
  expect((await git(made, "log", "--format=%s")).trim()).toBe("First commit")
  // Never written to again: the repo there is offered instead, and the list is unchanged.
  expect((await create("billing-api")).json()).toEqual({ error: "exists_repo", path: made })
  expect(homes.extraRepos(SPACE)).toEqual([made])
  expect((await app.inject({ method: "POST", url: "/api/spaces/w1/extra-repos/new", payload: { name: "x" } })).statusCode).toBe(403)
})
