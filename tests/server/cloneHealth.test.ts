import { existsSync } from "node:fs"
import { mkdir, writeFile } from "node:fs/promises"
import path from "node:path"
import { expect, test, vi } from "vitest"
import { checkCloneHealth, decideRemoval } from "../../src/server/repos/cloneHealth.js"
import type { CloneHealth } from "../../src/shared/cloneHealth.js"
import { workAtRisk } from "../../src/shared/cloneHealth.js"
import { runGit } from "../../src/server/core/git.js"
import { makeTempDir } from "./tempDir.js"

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 })

async function git(cwd: string, ...args: string[]): Promise<string> {
  const result = await runGit(cwd, ["-c", "user.name=Test", "-c", "user.email=test@example.invalid", "-c", "commit.gpgsign=false", ...args])
  if (result.code !== 0) throw new Error(`git ${args.join(" ")}: ${result.stderr}`)
  return result.stdout
}

// A clone of a local "upstream" whose origin URL then says it is acme/api; no network.
async function makeClone(): Promise<string> {
  const dir = await makeTempDir("got6-health-")
  const upstream = path.join(dir, "upstream")
  const clone = path.join(dir, "clone")
  await mkdir(upstream)
  await git(upstream, "init", "-b", "main")
  await writeFile(path.join(upstream, "a.txt"), "a")
  await git(upstream, "add", "a.txt")
  await git(upstream, "commit", "-m", "start")
  await git(dir, "clone", upstream, clone)
  await git(clone, "remote", "set-url", "origin", "https://github.com/acme/api.git")
  return clone
}

const deps = { git: runGit, exists: existsSync }
const record = (folder: string, github = "acme/api") => ({ path: folder, github, fetchedAt: 5000 })

const clean: CloneHealth = { folderExists: true, isRepo: true, origin: "acme/api", originMatches: true, fetchedAt: null, uncommitted: 0, unpushed: 0, stashes: 0, worktrees: 0, readFailed: false }
const facts = { inRoot: true, isLink: false, spaces: 0, agents: 0, health: clean }

test("a clean clone reports nothing at risk", async () => {
  const clone = await makeClone()
  expect(await checkCloneHealth(record(clone), deps)).toEqual({ folderExists: true, isRepo: true, origin: "acme/api", originMatches: true, fetchedAt: 5000, uncommitted: 0, unpushed: 0, stashes: 0, worktrees: 0, readFailed: false })
})

test("counts uncommitted files, unpushed commits and stashes", async () => {
  const clone = await makeClone()
  await writeFile(path.join(clone, "a.txt"), "changed")
  await writeFile(path.join(clone, "new.txt"), "new")
  expect((await checkCloneHealth(record(clone), deps)).uncommitted).toBe(2)
  await git(clone, "add", "-A")
  await git(clone, "commit", "-m", "local")
  await writeFile(path.join(clone, "a.txt"), "again")
  await git(clone, "stash")
  const health = await checkCloneHealth(record(clone), deps)
  expect(health).toMatchObject({ uncommitted: 0, unpushed: 1, stashes: 1 })
  expect(workAtRisk(health)).toEqual(["1 unpushed commit", "1 stash"])
})

test("counts linked worktrees", async () => {
  const clone = await makeClone()
  await git(clone, "worktree", "add", `${clone}-wt`, "-b", "other")
  expect((await checkCloneHealth(record(clone), deps)).worktrees).toBe(1)
})

test("a different origin does not match, and the URL is never returned", async () => {
  const clone = await makeClone()
  await git(clone, "remote", "set-url", "origin", "https://github.com/other/thing.git")
  expect(await checkCloneHealth(record(clone), deps)).toMatchObject({ origin: "other/thing", originMatches: false })
  await git(clone, "remote", "set-url", "origin", "https://user:secret@github.com/acme/api.git")
  const health = await checkCloneHealth(record(clone), deps)
  expect(health.originMatches).toBe(false)
  expect(JSON.stringify(health)).not.toContain("secret")
})

test("a missing folder and a plain folder are told apart", async () => {
  const dir = await makeTempDir("got6-health-")
  expect(await checkCloneHealth(record(path.join(dir, "gone")), deps)).toMatchObject({ folderExists: false, isRepo: false })
  expect(await checkCloneHealth(record(dir), deps)).toMatchObject({ folderExists: true, isRepo: false, originMatches: null })
})

test("removal: a healthy unused clone in the clones folder can go", () => {
  expect(decideRemoval(facts)).toEqual({ ok: true, action: "delete" })
})

test("removal: a missing folder only drops the record", () => {
  expect(decideRemoval({ ...facts, health: { ...clean, folderExists: false, isRepo: false } })).toEqual({ ok: true, action: "forget" })
})

test("removal: refuses outside the folder, links, use, work and non-repos, and says why", () => {
  expect(decideRemoval({ ...facts, inRoot: false })).toMatchObject({ ok: false, error: "outside" })
  expect(decideRemoval({ ...facts, isLink: true })).toMatchObject({ ok: false, error: "outside" })
  expect(decideRemoval({ ...facts, spaces: 2, agents: 1 })).toEqual({ ok: false, error: "in_use", why: ["2 spaces use it", "1 agent is running in it"] })
  expect(decideRemoval({ ...facts, health: { ...clean, uncommitted: 3, unpushed: 2, stashes: 1 } })).toEqual({ ok: false, error: "has_work", why: ["3 uncommitted changes", "2 unpushed commits", "1 stash"] })
  expect(decideRemoval({ ...facts, health: { ...clean, isRepo: false } })).toMatchObject({ ok: false, error: "not_a_repo" })
})

test("removal fails closed when a git read fails", async () => {
  const clone = await makeClone()
  const failingStash: typeof deps = { ...deps, git: async (folder, args) => (args[0] === "stash" ? { code: 128, stdout: "", stderr: "lock" } : deps.git(folder, args)) }
  const health = await checkCloneHealth(record(clone), failingStash)
  expect(health.readFailed).toBe(true)
  expect(decideRemoval({ ...facts, health })).toEqual({ ok: false, error: "has_work", why: ["Got6 could not read its git state"] })
})
