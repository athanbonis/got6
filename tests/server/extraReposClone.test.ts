import { rm } from "node:fs/promises"
import path from "node:path"
import Fastify, { type FastifyInstance } from "fastify"
import { afterEach, beforeEach, expect, test, vi } from "vitest"
import type { EngineSnapshot } from "../../src/server/engine/engine.js"
import { registerExtraReposRoutes } from "../../src/server/repos/extraReposRoutes.js"
import { runGit, type GitRunner } from "../../src/server/core/git.js"
import { createCloner, type Cloner } from "../../src/server/repos/managedRepo.js"
import { createCloneSources, createNewRepoTrust, type CloneSources, type NewRepoTrust } from "../../src/server/repos/repoTrustPolicy.js"
import { createHomeResolver, openSpaceHomes, type SpaceHomes } from "../../src/server/spaces/spaceHomes.js"
import { makeTempDir } from "./tempDir.js"

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 })

// Never the network: "clone" makes a local repo with the asked-for remote.
const SPACE = { id: "w1", label: "alpha" }
const SNAPSHOT: EngineSnapshot = { spaces: [SPACE], agents: [] }

let dir: string
let root: string
let homes: SpaceHomes
let app: FastifyInstance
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

async function build(clone: Cloner | undefined, repoTrust?: NewRepoTrust, sources?: CloneSources): Promise<void> {
  app = Fastify()
  registerExtraReposRoutes(app, {
    poller: { current: () => SNAPSHOT },
    withFreshSnapshot: async (_reply, change) => {
      log.push("guard")
      return change(SNAPSHOT)
    },
    spaceHomes: homes,
    homes: createHomeResolver(homes, {}),
    git: runGit,
    clone,
    repoTrust,
    cloneSourceOf: sources?.of,
  })
  await app.ready()
}

beforeEach(async () => {
  dir = await makeTempDir("got6-extra-clone-")
  root = path.join(dir, "Got6")
  homes = await openSpaceHomes(path.join(dir, "data"))
  log = []
})
afterEach(async () => {
  await app.close()
  await rm(dir, { recursive: true, force: true })
})

const save = (repos: unknown[]) => app.inject({ method: "PUT", url: "/api/spaces/w1/extra-repos", payload: { repos } })

test("org/repo is cloned into the managed folder before the guard is taken, and its folder is stored", async () => {
  await build(createCloner({ root, git: fakeClones() }))
  expect(homes.trusted(SPACE)).toBe(true)
  expect((await save(["acme/api"])).statusCode).toBe(204)
  // A clone turns the space's repo trust off.
  expect(homes.trusted(SPACE)).toBe(false)
  expect(log).toEqual(["clone https://github.com/acme/api.git", "guard"])
  expect(homes.extraRepos(SPACE)).toEqual([path.join(root, "acme", "api")])
  // A checkout of the same repo is reused, not cloned again.
  expect((await save(["https://github.com/acme/api"])).statusCode).toBe(204)
  expect(log.filter((line) => line.startsWith("clone"))).toHaveLength(1)
})

test("if the space can't be marked untrusted, the cloned repo is not added", async () => {
  await build(createCloner({ root, git: fakeClones() }))
  homes.setTrusted = async () => {
    throw new Error("disk full")
  }
  expect((await save(["acme/api"])).statusCode).toBe(500)
  expect(homes.extraRepos(SPACE)).toEqual([])
})

test("clone errors are refused with the clone route's codes and the entry's index", async () => {
  await build(createCloner({ root, git: fakeClones("fatal: Authentication failed") }))
  expect((await save(["C:/x", "acme/api"]))).toMatchObject({ statusCode: 502 })
  expect((await save(["acme/api"])).json()).toEqual({ error: "auth", index: 0 })
  await build(createCloner({ root, git: fakeClones("fatal: boom") }))
  expect((await save(["acme/api"])).json()).toEqual({ error: "clone_failed", index: 0 })
  expect(homes.extraRepos(SPACE)).toEqual([])
})

test("a folder of another repo where the clone would go is refused as other_remote", async () => {
  await git(dir, "init", "-b", "main", path.join(root, "acme", "api"))
  await build(createCloner({ root, git: fakeClones() }))
  const res = await save(["acme/api"])
  expect(res.statusCode).toBe(409)
  expect(res.json()).toEqual({ error: "other_remote", index: 0 })
})

test("a second save for a repo still cloning is refused like the clone route", async () => {
  await build(async () => ({ ok: false, error: "cloning" }))
  const res = await save(["acme/api"])
  expect(res.statusCode).toBe(409)
  expect(res.json()).toEqual({ error: "cloning", index: 0 })
})

test("without a managed folder, org/repo is refused and nothing is cloned", async () => {
  await build(undefined)
  expect((await save(["acme/api"])).json()).toEqual({ error: "no_managed", index: 0 })
  expect(log).toEqual([])
})

// Org trust reads only the source the cloner recorded, never the folder's remote.
async function buildTrusted(repoTrust: NewRepoTrust): Promise<void> {
  const sources = createCloneSources()
  await build(createCloner({ root, git: fakeClones() }, sources), repoTrust, sources)
}

type PolicyOptions = { orgs?: string[]; login?: string | null | "throws"; trustAll?: boolean }
const policy = (options: PolicyOptions = {}): NewRepoTrust =>
  createNewRepoTrust({
    trustAll: () => options.trustAll === true,
    trustedOrgs: () => options.orgs ?? [],
    ownLogin: async () => {
      if (options.login === "throws") throw new Error("gh failed")
      return options.login ?? null
    },
  })

test("an extra repo from the owner's own login or a trusted org keeps the space trusted", async () => {
  await buildTrusted(policy({ login: "Me" }))
  expect((await save(["me/tool"])).statusCode).toBe(204)
  expect(homes.trusted(SPACE)).toBe(true)
  await buildTrusted(policy({ orgs: ["acme"] }))
  expect((await save(["Acme/api"])).statusCode).toBe(204)
  expect(homes.trusted(SPACE)).toBe(true)
})

test("an extra repo from anyone else, a look-alike org, or when gh fails makes the space untrusted", async () => {
  type Case = [string, PolicyOptions]
  const cases: Case[] = [
    ["evil/tool", { orgs: ["acme"], login: "me" }],
    ["acme-evil/tool", { orgs: ["acme"], login: null }],
    ["me2/tool", { login: "me" }],
    ["me/tool", { login: null }],
    ["me/tool", { login: "throws" }],
  ]
  for (const [spec, options] of cases) {
    await homes.setTrusted(SPACE, true)
    await buildTrusted(policy(options))
    expect((await save([spec])).statusCode).toBe(204)
    expect(homes.trusted(SPACE)).toBe(false)
  }
})

test("one untrusted owner among the extra repos makes the space untrusted; a space already untrusted stays so", async () => {
  await buildTrusted(policy({ orgs: ["acme"] }))
  expect((await save(["acme/api", "evil/tool"])).statusCode).toBe(204)
  expect(homes.trusted(SPACE)).toBe(false)
  expect((await save(["acme/api"])).statusCode).toBe(204)
  expect(homes.trusted(SPACE)).toBe(false)
})

test("a reused folder Got6 did not clone has no source, so it makes the space untrusted even if its remote names a trusted org", async () => {
  const spoof = path.join(root, "acme", "api")
  await git(dir, "init", "-b", "main", spoof)
  await git(spoof, "commit", "--allow-empty", "-m", "init")
  await git(spoof, "remote", "add", "origin", "https://github.com/acme/api.git")
  await buildTrusted(policy({ orgs: ["acme"] }))
  expect((await save(["acme/api"])).statusCode).toBe(204)
  expect(log).not.toContain("clone https://github.com/acme/api.git")
  expect(homes.trusted(SPACE)).toBe(false)
})

test("with trust all repos on, an extra repo from any org keeps the space trusted, recorded source or not", async () => {
  const reused = path.join(root, "stranger", "old")
  await git(dir, "init", "-b", "main", reused)
  await git(reused, "commit", "--allow-empty", "-m", "init")
  await git(reused, "remote", "add", "origin", "https://github.com/stranger/old.git")
  await buildTrusted(policy({ trustAll: true }))
  expect((await save(["evil/tool", "stranger/old"])).statusCode).toBe(204)
  expect(homes.trusted(SPACE)).toBe(true)
})
