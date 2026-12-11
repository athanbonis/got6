import { mkdir, readFile, rm, writeFile } from "node:fs/promises"
import path from "node:path"
import type { FastifyInstance } from "fastify"
import { afterEach, beforeEach, expect, test, vi } from "vitest"
import { buildApp } from "../../src/server/http/app.js"
import { runGit } from "../../src/server/core/git.js"
import { createPoller } from "../../src/server/engine/poller.js"
import { openProfile } from "../../src/server/settings/profile.js"
import { openSpaceHomes } from "../../src/server/spaces/spaceHomes.js"
import { openStore } from "../../src/server/messages/store.js"
import { createMemoryWorktreeRecords, type WorktreeRecords } from "../../src/server/worktrees/worktreeRecords.js"
import { fakeEngine, type FakeEngine } from "./fakes.js"
import { sessionHeaders } from "./session.js"
import { makeTempDir } from "./tempDir.js"

// agy counts as found; nothing runs it (the engine is a fake).
vi.mock("../../src/server/engine/antigravity/antigravityProgram.js", async (original) => ({ ...(await original<typeof import("../../src/server/engine/antigravity/antigravityProgram.js")>()), agyLaunch: () => ({ file: "agy", prefix: [] }) }))
vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 })

const KEY = "session-key-0123456789"
const COOKIE = sessionHeaders(KEY)
const SPACE = { id: "w1", label: "alpha" }

let dir: string
let repo: string
let engine: FakeEngine
let records: WorktreeRecords
let app: FastifyInstance

async function git(cwd: string, ...args: string[]): Promise<string> {
  const result = await runGit(cwd, ["-c", "user.name=Test", "-c", "user.email=test@example.invalid", "-c", "commit.gpgsign=false", ...args])
  if (result.code !== 0) throw new Error(`git ${args.join(" ")}: ${result.stderr}`)
  return result.stdout
}

beforeEach(async () => {
  dir = await makeTempDir("got6-agy-worktree-")
  repo = path.join(dir, "repo")
  await git(dir, "init", "-b", "main", repo)
  await writeFile(path.join(repo, ".gitignore"), ".env*\n")
  await writeFile(path.join(repo, ".worktreeinclude"), "/.env\n")
  await git(repo, "add", ".gitignore", ".worktreeinclude")
  await git(repo, "commit", "-m", "init")
  await writeFile(path.join(repo, ".env"), "A=1")
  const store = await openStore(dir)
  engine = fakeEngine()
  const poller = createPoller(engine, store)
  await poller.tick()
  const homes = await openSpaceHomes(dir)
  await homes.set(SPACE, repo)
  records = createMemoryWorktreeRecords()
  app = buildApp({ engine, store, poller, spaceHomes: homes, profile: await openProfile(dir, { readGitConfig: async () => "", userName: () => "ada" }), sessionKey: KEY, hookToken: "hook", webRoot: null, worktrees: records })
})

afterEach(async () => {
  await app.close()
  await rm(dir, { recursive: true, force: true })
})

const start = () => app.inject({ method: "POST", url: "/api/spaces/w1/agents", headers: COOKIE, payload: { name: "fixer", kind: "antigravity", cwd: repo, worktree: true } })

test("Antigravity starts in a worktree Got6 made, even with no setup command, recorded for cleanup", async () => {
  expect((await start()).statusCode).toBe(201)
  const folder = path.join(repo, ".claude", "worktrees", "fixer")
  expect(engine.creates[0][1]).toBe(folder)
  // No worktree flag: agy starts in the folder.
  expect(engine.starts[0]).toEqual(["fixer", "antigravity", expect.any(String)])
  expect(await readFile(path.join(folder, ".env"), "utf8")).toBe("A=1")
  expect((await git(folder, "branch", "--show-current")).trim()).toBe("worktree-fixer")
  expect(records.find({ paneId: engine.starts[0][2] as string, name: "fixer" })).toMatchObject({ repo, branch: "worktree-fixer", base: "main" })
})

test("when Got6 can't make the worktree, Antigravity does not start in the main checkout", async () => {
  await mkdir(path.join(repo, ".claude", "worktrees", "fixer"), { recursive: true })
  await writeFile(path.join(repo, ".claude", "worktrees", "fixer", "taken.txt"), "x")
  const response = await start()
  expect(response.statusCode).toBe(502)
  expect(response.json()).toEqual({ error: "worktree_failed" })
  expect(engine.starts).toEqual([])
})
