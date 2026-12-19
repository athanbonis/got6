import { readFile, rm, writeFile } from "node:fs/promises"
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
  dir = await makeTempDir("got6-from-kept-")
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

const start = (fromKept: unknown) => app.inject({ method: "POST", url: "/api/spaces/w1/agents", headers: COOKIE, payload: { name: "second", kind: "antigravity", cwd: repo, worktree: true, fromKept } })

test("from_kept starts the new agent's worktree from the saved state", async () => {
  // A saved state: a commit on top of HEAD holding an untracked file, under the kept ref of the agent that had the slot.
  await git(repo, "worktree", "add", "-b", "worktree-first", path.join(dir, "old"), "main")
  await writeFile(path.join(dir, "old", "unfinished.txt"), "half done")
  await git(path.join(dir, "old"), "add", "-A")
  await git(path.join(dir, "old"), "commit", "-m", "saved")
  await git(repo, "update-ref", "refs/got6/kept/first", (await git(path.join(dir, "old"), "rev-parse", "HEAD")).trim())
  const response = await start("first")
  expect(response.statusCode).toBe(201)
  const folder = path.join(repo, ".claude", "worktrees", "second")
  expect(await readFile(path.join(folder, "unfinished.txt"), "utf8")).toBe("half done")
  expect((await git(folder, "branch", "--show-current")).trim()).toBe("worktree-second")
  expect(records.find({ paneId: engine.starts[0][2] as string, name: "second" })).toMatchObject({ repo, branch: "worktree-second" })
})

test("from_kept: a name that is not a kept ref is refused, and a kept ref that does not exist is not found", async () => {
  const bad = await start("../../heads/main")
  expect(bad.statusCode).toBe(400)
  expect(bad.json()).toEqual({ error: "bad_kept" })
  const missing = await start("nothing-here")
  expect(missing.statusCode).toBe(404)
  expect(missing.json()).toEqual({ error: "no_kept" })
  expect(engine.starts).toEqual([])
})

test("from_kept with a bare name starts from the newest save; a suffixed name is exact", async () => {
  for (const [ref, content] of [["first", "one"], ["first-2", "two"]] as const) {
    const old = path.join(dir, `old-${ref}`)
    await git(repo, "worktree", "add", "-b", `worktree-${ref}`, old, "main")
    await writeFile(path.join(old, "note.txt"), content)
    await git(old, "add", "-A")
    await git(old, "commit", "-m", "saved")
    await git(repo, "update-ref", `refs/got6/kept/${ref}`, (await git(old, "rev-parse", "HEAD")).trim())
  }
  const folder = path.join(repo, ".claude", "worktrees", "second")
  expect((await start("first")).statusCode).toBe(201)
  expect(await readFile(path.join(folder, "note.txt"), "utf8")).toBe("two")
  await git(repo, "worktree", "remove", "--force", folder)
  await git(repo, "branch", "-D", "worktree-second")
  expect((await start("first-1")).statusCode).toBe(404)
  expect((await start("first-2")).statusCode).toBe(201)
  expect(await readFile(path.join(folder, "note.txt"), "utf8")).toBe("two")
})
