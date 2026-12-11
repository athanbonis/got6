import { rm } from "node:fs/promises"
import path from "node:path"
import { afterEach, beforeEach, expect, test, vi } from "vitest"
import { MAX_EXTRA_REPOS } from "../../src/shared/extraRepos.js"
import { attachExtraRepo, type AttachDeps } from "../../src/server/repos/attachExtraRepo.js"
import type { EngineSnapshot } from "../../src/server/engine/engine.js"
import { runGit, type GitRunner } from "../../src/server/core/git.js"
import { createCloner, type Cloner } from "../../src/server/repos/managedRepo.js"
import { createHomeResolver, openSpaceHomes, type SpaceHomes } from "../../src/server/spaces/spaceHomes.js"
import { makeTempDir } from "./tempDir.js"

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 })

// Never the network: "clone" makes a local repo with the asked-for remote.
const SPACE = { id: "w1", label: "alpha" }
const SNAPSHOT: EngineSnapshot = { spaces: [SPACE], agents: [] }

let dir: string
let root: string
let homes: SpaceHomes
let log: string[]

async function git(cwd: string, ...args: string[]): Promise<void> {
  const result = await runGit(cwd, ["-c", "user.name=Test", "-c", "user.email=test@example.invalid", "-c", "commit.gpgsign=false", ...args])
  if (result.code !== 0) throw new Error(`git ${args.join(" ")}: ${result.stderr}`)
}

function fakeClones(fail: string | null = null): GitRunner {
  return async (cwd, args) => {
    if (args[0] !== "clone") return runGit(cwd, args)
    const at = args.indexOf("--")
    const url = args[at + 1] ?? ""
    log.push(`clone ${url}`)
    if (fail !== null) return { code: 128, stdout: "", stderr: fail }
    const target = args[at + 2] ?? ""
    await git(cwd, "init", "-b", "main", target)
    await git(target, "commit", "--allow-empty", "-m", "init")
    await git(target, "remote", "add", "origin", url)
    return { code: 0, stdout: "", stderr: "" }
  }
}

function deps(clone: Cloner | undefined, over: Partial<AttachDeps> = {}): AttachDeps {
  return {
    current: () => SNAPSHOT,
    runFresh: async (change) => {
      log.push("guard")
      return { ok: true, value: await change(SNAPSHOT) }
    },
    spaceHomes: homes,
    homes: createHomeResolver(homes, {}),
    git: runGit,
    clone,
    ...over,
  }
}

beforeEach(async () => {
  dir = await makeTempDir("got6-attach-extra-")
  root = path.join(dir, "Got6")
  homes = await openSpaceHomes(path.join(dir, "data"))
  log = []
})
afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

test("clones org/repo before the guard, adds its folder to Extra repos and untrusts the space", async () => {
  const done = await attachExtraRepo(deps(createCloner({ root, git: fakeClones() })), "w1", "acme/api")
  expect(done).toEqual({ ok: true, path: path.join(root, "acme", "api"), already: false, untrusted: true })
  expect(log).toEqual(["clone https://github.com/acme/api.git", "guard"])
  expect(homes.extraRepos(SPACE)).toEqual([path.join(root, "acme", "api")])
  // Without the repo-trust rules, a clone untrusts, as the Extra repos route does.
  expect(homes.trusted(SPACE)).toBe(false)
})

test("a repo whose owner is trusted (own login or a trusted org) keeps the space trusted", async () => {
  const asked: string[] = []
  const ownerTrusted = async (folder: string) => {
    asked.push(folder)
    return true
  }
  const done = await attachExtraRepo(deps(createCloner({ root, git: fakeClones() }), { ownerTrusted }), "w1", "acme/api")
  expect(done).toEqual({ ok: true, path: path.join(root, "acme", "api"), already: false, untrusted: false })
  expect(asked).toEqual([path.join(root, "acme", "api")])
  expect(homes.trusted(SPACE)).toBe(true)
  expect(homes.extraRepos(SPACE)).toEqual([path.join(root, "acme", "api")])
})

test("a repo whose owner is not trusted, or whose check fails, untrusts the space", async () => {
  const no = await attachExtraRepo(deps(createCloner({ root, git: fakeClones() }), { ownerTrusted: async () => false }), "w1", "acme/api")
  expect(no).toMatchObject({ ok: true, untrusted: true })
  expect(homes.trusted(SPACE)).toBe(false)
  await homes.setTrusted(SPACE, true)
  const failed = await attachExtraRepo(deps(createCloner({ root, git: fakeClones() }), { ownerTrusted: async () => Promise.reject(new Error("gh")) }), "w1", "acme/web")
  expect(failed).toMatchObject({ ok: true, untrusted: true })
  expect(homes.trusted(SPACE)).toBe(false)
})

test("an already added repo is a no-op", async () => {
  const clone = createCloner({ root, git: fakeClones() })
  await attachExtraRepo(deps(clone), "w1", "acme/api")
  const again = await attachExtraRepo(deps(clone), "w1", "https://github.com/acme/api")
  expect(again).toEqual({ ok: true, path: path.join(root, "acme", "api"), already: true, untrusted: false })
  expect(homes.extraRepos(SPACE)).toHaveLength(1)
})

test("a repo is added next to the ones already there", async () => {
  await homes.setExtraRepos(SPACE, [path.join(dir, "other")])
  await git(dir, "init", "-b", "main", path.join(dir, "other"))
  await attachExtraRepo(deps(createCloner({ root, git: fakeClones() })), "w1", "acme/api")
  expect(homes.extraRepos(SPACE)).toEqual([path.join(dir, "other"), path.join(root, "acme", "api")])
})

test("at the limit nothing is cloned and nothing changes", async () => {
  await homes.setExtraRepos(SPACE, Array.from({ length: MAX_EXTRA_REPOS }, (_, index) => path.join(dir, `r${index}`)))
  const done = await attachExtraRepo(deps(createCloner({ root, git: fakeClones() })), "w1", "acme/api")
  expect(done).toEqual({ ok: false, error: "too_many" })
  expect(log).toEqual([])
  expect(homes.extraRepos(SPACE)).toHaveLength(MAX_EXTRA_REPOS)
  expect(homes.trusted(SPACE)).toBe(true)
})

test("a failed clone changes nothing: no repo added, trust kept", async () => {
  expect(await attachExtraRepo(deps(createCloner({ root, git: fakeClones("fatal: Authentication failed") })), "w1", "acme/api")).toEqual({ ok: false, error: "auth" })
  expect(await attachExtraRepo(deps(createCloner({ root, git: fakeClones("fatal: boom") })), "w1", "acme/api")).toEqual({ ok: false, error: "clone_failed" })
  expect(homes.extraRepos(SPACE)).toEqual([])
  expect(homes.trusted(SPACE)).toBe(true)
  expect(log.filter((line) => line === "guard")).toEqual([])
})

test("a clone already running for the repo is refused", async () => {
  expect(await attachExtraRepo(deps(async () => ({ ok: false, error: "cloning" })), "w1", "acme/api")).toEqual({ ok: false, error: "cloning" })
})

test("if the space can't be marked untrusted, the repo is not added", async () => {
  homes.setTrusted = async () => {
    throw new Error("disk full")
  }
  expect(await attachExtraRepo(deps(createCloner({ root, git: fakeClones() })), "w1", "acme/api")).toEqual({ ok: false, error: "save_failed" })
  expect(homes.extraRepos(SPACE)).toEqual([])
})

test("a space that is gone, a bad repo and no managed folder are refused", async () => {
  const clone = createCloner({ root, git: fakeClones() })
  expect(await attachExtraRepo(deps(clone, { current: () => ({ spaces: [], agents: [] }) }), "w1", "acme/api")).toEqual({ ok: false, error: "not_found" })
  expect(await attachExtraRepo(deps(clone), "w1", "not a repo")).toEqual({ ok: false, error: "bad_repo" })
  expect(await attachExtraRepo(deps(undefined), "w1", "acme/api")).toEqual({ ok: false, error: "no_managed" })
  expect(log).toEqual([])
})

test("a busy guard or a space that vanished while cloning changes nothing", async () => {
  const clone = createCloner({ root, git: fakeClones() })
  expect(await attachExtraRepo(deps(clone, { runFresh: async () => ({ ok: false, error: "busy" }) }), "w1", "acme/api")).toEqual({ ok: false, error: "busy" })
  expect(await attachExtraRepo(deps(clone, { runFresh: async (change) => ({ ok: true, value: await change({ spaces: [], agents: [] }) }) }), "w1", "acme/api")).toEqual({ ok: false, error: "not_found" })
  expect(homes.extraRepos(SPACE)).toEqual([])
})
