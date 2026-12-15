import { existsSync } from "node:fs"
import { readFile, rm, writeFile } from "node:fs/promises"
import path from "node:path"
import type { FastifyInstance } from "fastify"
import { afterEach, beforeEach, expect, test, vi } from "vitest"
import { buildApp } from "../../src/server/http/app.js"
import { runGit } from "../../src/server/core/git.js"
import { createPoller } from "../../src/server/engine/poller.js"
import { openProfile } from "../../src/server/settings/profile.js"
import type { SetupRun } from "../../src/server/worktrees/setupCommand.js"
import { openSpaceHomes, type SpaceHomes } from "../../src/server/spaces/spaceHomes.js"
import { openStore, type Store } from "../../src/server/messages/store.js"
import { createMemoryWorktreeRecords, type WorktreeRecords } from "../../src/server/worktrees/worktreeRecords.js"
import { fakeEngine, type FakeEngine } from "./fakes.js"
import { sessionHeaders } from "./session.js"
import { makeTempDir } from "./tempDir.js"

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 })

// Temp repos and fake engines only; the setup command is a fake.
const KEY = "session-key-0123456789"
const COOKIE = sessionHeaders(KEY)
const SPACE = { id: "w1", label: "alpha" }

let dir: string
let repo: string
let store: Store
let engine: FakeEngine
let homes: SpaceHomes
let records: WorktreeRecords
let app: FastifyInstance
let poller: ReturnType<typeof createPoller>
let runs: [string, string][]
let finishRun: (result: SetupRun) => void
let waitGate: Promise<void>
let openWait: () => void

async function git(cwd: string, ...args: string[]): Promise<string> {
  const result = await runGit(cwd, ["-c", "user.name=Test", "-c", "user.email=test@example.invalid", "-c", "commit.gpgsign=false", ...args])
  if (result.code !== 0) throw new Error(`git ${args.join(" ")}: ${result.stderr}`)
  return result.stdout
}

async function until(check: () => boolean): Promise<void> {
  for (let i = 0; i < 200 && !check(); i++) await new Promise((resolve) => setTimeout(resolve, 25))
  expect(check()).toBe(true)
}

beforeEach(async () => {
  dir = await makeTempDir("got6-setup-routes-")
  repo = path.join(dir, "repo")
  await git(dir, "init", "-b", "main", repo)
  await writeFile(path.join(repo, ".gitignore"), ".env*\n")
  await git(repo, "add", ".gitignore")
  await git(repo, "commit", "-m", "init")
  await writeFile(path.join(repo, ".env"), "A=1")
  store = await openStore(dir)
  engine = fakeEngine()
  poller = createPoller(engine, store)
  await poller.tick()
  homes = await openSpaceHomes(dir)
  await homes.set(SPACE, repo)
  records = createMemoryWorktreeRecords()
  runs = []
  waitGate = new Promise((resolve) => {
    openWait = resolve
  })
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
    runSetup: (command, cwd) => {
      runs.push([command, cwd])
      return new Promise((resolve) => {
        finishRun = resolve
      })
    },
    setupWait: () => waitGate,
  })
})
afterEach(async () => {
  await app.close()
  await rm(dir, { recursive: true, force: true })
})

const save = (payload: { files: unknown[]; command: string }) => app.inject({ method: "PUT", url: "/api/spaces/w1/worktree-setup", headers: COOKIE, payload })
const start = () => app.inject({ method: "POST", url: "/api/spaces/w1/agents", headers: COOKIE, payload: { name: "fixer", kind: "claude", cwd: repo, worktree: true } })
const notes = () => store.notes().map((note) => note.text)

// The new agent shows in the engine's list once started.
async function listNewAgent(cwd: string): Promise<void> {
  engine.snap?.agents.push({ paneId: "w1:p9", tabId: "w1:t9", workspaceId: "w1", name: "fixer", agentType: "claude", status: "idle", sessionId: "s-9", cwd })
  await poller.tick()
}

test("the Settings tab reads and saves the setup; only ignored files may be ticked", async () => {
  const empty = await app.inject({ method: "GET", url: "/api/spaces/w1/worktree-setup", headers: COOKIE })
  expect(empty.json()).toEqual({ available: true, files: [], command: "", candidates: [".env"], otherLines: [] })

  expect((await save({ files: [".gitignore"], command: "" })).json()).toEqual({ error: "bad_file", index: 0 })
  expect((await save({ files: [], command: "a\nb" })).statusCode).toBe(400)
  expect((await save({ files: [".env"], command: "pnpm install" })).statusCode).toBe(204)

  const saved = await app.inject({ method: "GET", url: "/api/spaces/w1/worktree-setup", headers: COOKIE })
  expect(saved.json()).toMatchObject({ files: [".env"], command: "pnpm install" })
  expect(await readFile(path.join(repo, ".worktreeinclude"), "utf8")).toContain("/.env")
  expect(homes.setupCommand(SPACE)).toBe("pnpm install")

  const unauth = await app.inject({ method: "PUT", url: "/api/spaces/w1/worktree-setup", payload: { files: [], command: "" } })
  expect(unauth.statusCode).toBe(403)
})

test("with no setup command, Got6 still makes the worktree and the agent starts in it", async () => {
  expect((await start()).statusCode).toBe(201)
  expect(engine.creates[0][1]).toBe(path.join(repo, ".claude", "worktrees", "fixer"))
  expect(engine.starts[0][3]).toBeUndefined()
  expect(runs).toEqual([])
})

test("Got6's own engine: Got6 makes the worktree, copies the files and runs setup before any message", async () => {
  await save({ files: [".env"], command: "pnpm install" })
  expect((await start()).statusCode).toBe(201)
  const folder = path.join(repo, ".claude", "worktrees", "fixer")
  expect(engine.creates[0][1]).toBe(folder)
  // No --worktree: the agent starts in the folder Got6 made.
  expect(engine.starts[0]).toHaveLength(3)
  expect(await readFile(path.join(folder, ".env"), "utf8")).toBe("A=1")
  expect(records.find({ paneId: "w1:p9", name: "fixer" })).toMatchObject({ repo, branch: "worktree-fixer", base: "main" })

  await until(() => runs.length === 1)
  expect(runs[0]).toEqual(["pnpm install", folder])
  await listNewAgent(folder)
  const blocked = await app.inject({ method: "POST", url: "/api/messages", headers: COOKIE, payload: { paneId: "w1:p9", text: "hello" } })
  expect(blocked.statusCode).toBe(409)
  expect(blocked.json()).toEqual({ error: "setting_up" })
  expect(engine.prompts).toEqual([])

  finishRun({ code: 0, timedOut: false, ms: 42_000, tail: "" })
  await until(() => notes().includes("Worktree set up in 42s."))
  expect(notes()).toContain("Setting up worktree…")
  const sent = await app.inject({ method: "POST", url: "/api/messages", headers: COOKIE, payload: { paneId: "w1:p9", text: "hello" } })
  expect(sent.statusCode).toBe(200)
})

test("Got6 makes the worktree too, the agent starts in it, and a failed setup still lets the agent work", async () => {
  engine.readyOnStart = true
  await save({ files: [], command: "pnpm install" })
  expect((await start()).statusCode).toBe(201)
  const folder = path.join(repo, ".claude", "worktrees", "fixer")
  expect(engine.creates[0][1]).toBe(folder)
  expect(engine.starts[0][3]).toBeUndefined()
  openWait()
  await until(() => runs.length === 1)
  expect(path.resolve(runs[0][1]).toLowerCase()).toBe(path.resolve(folder).toLowerCase())

  finishRun({ code: 1, timedOut: false, ms: 3000, tail: "boom session-key-123\n" })
  await until(() => notes().some((text) => text.startsWith("Worktree setup failed")))
  const failed = notes().find((text) => text.startsWith("Worktree setup failed")) ?? ""
  expect(failed).toContain("The agent started anyway.")
  expect(failed).not.toContain(KEY)
})

test("a tab that could not be made takes Got6's new worktree and branch away again", async () => {
  await save({ files: [".env"], command: "pnpm install" })
  engine.createResult = { ok: false, detail: "no" }
  expect((await start()).statusCode).toBe(502)
  expect(existsSync(path.join(repo, ".claude", "worktrees", "fixer"))).toBe(false)
  expect((await runGit(repo, ["rev-parse", "--verify", "--quiet", "refs/heads/worktree-fixer"])).code).not.toBe(0)
  expect(runs).toEqual([])
})

test("a failed start opens the gate again", async () => {
  await save({ files: [], command: "pnpm install" })
  engine.startResult = { ok: false, detail: "no" }
  expect((await start()).statusCode).toBe(502)
  expect(runs).toEqual([])
  await listNewAgent(path.join(repo, ".claude", "worktrees", "fixer"))
  const sent = await app.inject({ method: "POST", url: "/api/messages", headers: COOKIE, payload: { paneId: "w1:p9", text: "hello" } })
  expect(sent.statusCode).not.toBe(409)
  expect(existsSync(path.join(repo, ".claude", "worktrees", "fixer"))).toBe(true)
})
