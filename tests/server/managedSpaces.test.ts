import { mkdir, readdir, rm, symlink } from "node:fs/promises"
import path from "node:path"
import type { FastifyInstance } from "fastify"
import { afterEach, beforeEach, expect, test } from "vitest"
import { adapterFor } from "../../src/server/engine/adapters.js"
import { buildApp } from "../../src/server/http/app.js"
import type { EngineSnapshot } from "../../src/server/engine/engine.js"
import type { GhResult } from "../../src/server/core/gh.js"
import type { GitResult, GitRunner } from "../../src/server/core/git.js"
import { createSettingsService } from "../../src/server/settings/settingsService.js"
import { createMemorySettingsStore } from "../../src/server/settings/settingsStore.js"
import { openTrustedOrgs } from "../../src/server/repos/trustedOrgs.js"
import { createPoller } from "../../src/server/engine/poller.js"
import { openProfile } from "../../src/server/settings/profile.js"
import { openSpaceHomes, type SpaceHomes } from "../../src/server/spaces/spaceHomes.js"
import { openStore } from "../../src/server/messages/store.js"
import type { WorktreeCleaner } from "../../src/server/worktrees/worktreeCleanup.js"
import { createMemoryWorktreeRecords, type WorktreeRecords } from "../../src/server/worktrees/worktreeRecords.js"
import { SUPPORTED_AGENT_TYPES } from "../../src/shared/types.js"
import { fakeEngine, type FakeEngine } from "./fakes.js"
import { sessionHeaders } from "./session.js"
import { tempDir } from "./tempDir.js"

const KEY = "session-key-123"
const COOKIE = sessionHeaders(KEY)
const KIND = SUPPORTED_AGENT_TYPES[0]
const ALPHA = { id: "w1", label: "alpha" }

let dir: string
let root: string
let app: FastifyInstance
let engine: FakeEngine
let spaceHomes: SpaceHomes
let records: WorktreeRecords
let gitCalls: { cwd: string; args: string[] }[]
let gitAnswer: GitResult
let prepares: { repo: string; branch: string }[]

// Never runs git; a clone only makes its target folder.
const fakeGit: GitRunner = async (cwd, args) => {
  gitCalls.push({ cwd, args })
  if (args[0] === "clone" && gitAnswer.code === 0) await mkdir(path.join(args.at(-1) ?? "", ".git"), { recursive: true })
  return gitAnswer
}

const fakeCleaner: WorktreeCleaner = {
  async prepare(agent, repo, branch) {
    prepares.push({ repo, branch })
    return { paneId: agent.paneId, name: agent.name, repo, branch, base: "main" }
  },
  async inspect() {
    throw new Error("not used")
  },
  async cleanUp() {
    throw new Error("not used")
  },
  async retire() {
    throw new Error("not used")
  },
}

async function setup(snap?: EngineSnapshot, more: Partial<Parameters<typeof buildApp>[0]> = {}): Promise<void> {
  const store = await openStore(dir)
  engine = fakeEngine(snap)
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
    worktrees: records,
    worktreeCleaner: fakeCleaner,
    managed: { root, git: fakeGit },
    ...more,
  })
}

beforeEach(async () => {
  dir = await tempDir("got6-managed-spaces-")
  root = path.join(dir, "Got6")
  spaceHomes = await openSpaceHomes(dir)
  records = createMemoryWorktreeRecords()
  gitCalls = []
  gitAnswer = { code: 0, stdout: "", stderr: "" }
  prepares = []
  await setup()
})
afterEach(async () => {
  await app.close()
  await rm(dir, { recursive: true, force: true })
})

const createSpace = (payload: Record<string, unknown>) => app.inject({ method: "POST", url: "/api/spaces", headers: COOKIE, payload })
const startAgent = (payload: Record<string, unknown>) => app.inject({ method: "POST", url: "/api/spaces/w1/agents", headers: COOKIE, payload })

async function gitRepo(folder: string): Promise<string> {
  await mkdir(path.join(folder, ".git"), { recursive: true })
  return folder
}

test("a bad or taken name never makes a folder", async () => {
  expect((await createSpace({ name: "-x" })).statusCode).toBe(400)
  expect((await createSpace({ name: "ALPHA" })).statusCode).toBe(409)
  expect(gitCalls).toEqual([])
})

test("a cloned repo's folder is still taken as given; its remote is never read", async () => {
  const clone = await gitRepo(path.join(root, "acme", "shop"))
  expect((await createSpace({ name: "shop", cwd: clone })).statusCode).toBe(201)
  expect(engine.workspaceCreates).toEqual([["shop", clone]])
  expect(gitCalls).toEqual([])
})

async function withTrust(options: { login?: GhResult; orgs?: string[]; trustAll?: boolean }): Promise<{ ghCalls: string[][] }> {
  const ghCalls: string[][] = []
  const trustedOrgs = await openTrustedOrgs(dir)
  for (const org of options.orgs ?? []) await trustedOrgs.add(org)
  const got6Settings = createSettingsService({ store: createMemorySettingsStore(), sources: () => ({ user: {}, policy: {} }) })
  if (options.trustAll === true) await got6Settings.change("repoTrustDefault", true)
  await app.close()
  await setup(undefined, {
    trustedOrgs,
    got6Settings,
    prStatusGh: async (args) => {
      ghCalls.push(args)
      return options.login ?? { code: 1, stdout: "", stderr: "not signed in", missing: false }
    },
  })
  return { ghCalls }
}

// Got6 clones the repo, then the space is made in it, as the page and the lead do.
const madeFromClone = async (name: string, owner: string): Promise<{ id: string; label: string }> => {
  const cloned = await app.inject({ method: "POST", url: "/api/repos/clone", headers: COOKIE, payload: { repo: `${owner}/${name}` } })
  expect(cloned.statusCode).toBe(201)
  engine.workspaceResult = { ok: true, workspaceId: `w-${name}` }
  const made = await createSpace({ name, cwd: cloned.json().path })
  expect(made.statusCode).toBe(201)
  const space = { id: made.json().workspaceId, label: name }
  expect(spaceHomes.source(space)).toBe(`${owner}/${name}`)
  return space
}

const trustOf = async (name: string, owner: string): Promise<boolean> => spaceHomes.trusted(await madeFromClone(name, owner))

// A folder in Got6's folder that Got6 did not clone; its remote says whatever an agent wrote there.
const madeFromSpoof = async (name: string, folder: string, remote: string): Promise<{ id: string; label: string }> => {
  gitAnswer = { code: 0, stdout: `${remote}\n`, stderr: "" }
  engine.workspaceResult = { ok: true, workspaceId: `w-${name}` }
  const made = await createSpace({ name, cwd: await gitRepo(path.join(root, folder)) })
  expect(made.statusCode).toBe(201)
  return { id: made.json().workspaceId, label: name }
}

test("a new space's clone of the owner's own repo starts trusted", async () => {
  const { ghCalls } = await withTrust({ login: { code: 0, stdout: "ada-dev\n", stderr: "", missing: false } })
  expect(await trustOf("notes", "Ada-Dev")).toBe(true)
  expect(ghCalls).toEqual([["api", "--hostname", "github.com", "user", "--jq", ".login"]])
  expect(await trustOf("tool", "ada-dev-evil")).toBe(false)
})

test("a clone from a trusted org starts trusted, without asking gh", async () => {
  const { ghCalls } = await withTrust({ orgs: ["AcmeCorp"] })
  expect(await trustOf("api", "acmecorp")).toBe(true)
  expect(ghCalls).toEqual([])
  expect(await trustOf("evil", "AcmeCorp-evil")).toBe(false)
})

test("a folder Got6 did not clone starts untrusted even when its remote names a trusted org", async () => {
  await withTrust({ orgs: ["acme"] })
  const space = await madeFromSpoof("spoof", "acme/spoof", "https://github.com/acme/spoof.git")
  expect(spaceHomes.trusted(space)).toBe(false)
  expect(spaceHomes.source(space)).toBeNull()
})

test("trust-org trusts the org's recorded clones, never a space whose origin was rewritten to that org", async () => {
  await withTrust({})
  const api = await madeFromClone("api", "acme")
  const web = await madeFromClone("web", "acme")
  const evil = await madeFromSpoof("tool", "evil/tool", "https://github.com/acme/x.git")
  expect(spaceHomes.trusted(api)).toBe(false)
  const view = await app.inject({ method: "GET", url: `/api/spaces/${api.id}/repo-trust`, headers: COOKIE })
  expect(view.json()).toEqual({ on: false, org: "acme", also: ["web"] })
  expect((await app.inject({ method: "GET", url: `/api/spaces/${evil.id}/repo-trust`, headers: COOKIE })).json()).toEqual({ on: false, org: null, also: [] })
  expect((await app.inject({ method: "POST", url: `/api/spaces/${api.id}/trust-org`, headers: COOKIE })).statusCode).toBe(200)
  expect([api, web, evil].map((space) => spaceHomes.trusted(space))).toEqual([true, true, false])
})

test("an unknown repo starts untrusted, also when gh is signed out", async () => {
  await withTrust({ orgs: ["acme"] })
  expect(await trustOf("thing", "stranger")).toBe(false)
})

test("with trust all repos on, any clone starts trusted", async () => {
  const { ghCalls } = await withTrust({ trustAll: true })
  expect(await trustOf("thing", "stranger")).toBe(true)
  // Also a folder Got6 did not clone this run.
  expect(spaceHomes.trusted(await madeFromSpoof("other", "evil/other", "https://github.com/evil/other.git"))).toBe(true)
  expect(ghCalls).toEqual([])
})

test("a clone's space starts untrusted; a plain folder Got6 makes stays trusted", async () => {
  const clone = await gitRepo(path.join(root, "acme", "shop"))
  const made = await createSpace({ name: "shop", cwd: clone })
  expect(made.statusCode).toBe(201)
  expect(spaceHomes.trusted({ id: made.json().workspaceId, label: "shop" })).toBe(false)
  const plain = await createSpace({ name: "notes" })
  expect(plain.statusCode).toBe(201)
  expect(spaceHomes.trusted({ id: plain.json().workspaceId, label: "notes" })).toBe(true)
})

test("a clone's space whose untrusted mark can't be saved is closed again, never left trusted", async () => {
  const clone = await gitRepo(path.join(root, "acme", "shop"))
  spaceHomes.set = async () => {
    throw new Error("disk full")
  }
  const made = await createSpace({ name: "shop", cwd: clone })
  expect(made.statusCode).toBe(500)
  expect(made.json()).toEqual({ error: "save_failed" })
  expect(engine.workspaceCloses).toHaveLength(1)
})

test("a folder outside Got6's folder is refused and reaches neither the engine nor git", async () => {
  const outside = await gitRepo(path.join(dir, "elsewhere", "shop"))
  const res = await createSpace({ name: "shop", cwd: outside })
  expect(res.statusCode).toBe(400)
  expect(res.json()).toEqual({ error: "outside_workspace" })
  // The root itself is not a clone either.
  await mkdir(root, { recursive: true })
  expect((await createSpace({ name: "shop", cwd: root })).json()).toEqual({ error: "outside_workspace" })
  expect(engine.workspaceCreates).toEqual([])
  expect(gitCalls).toEqual([])
})

test("a link inside Got6's folder that points outside it is refused", async () => {
  const outside = await gitRepo(path.join(dir, "elsewhere", "shop"))
  const link = path.join(root, "acme", "shop")
  await mkdir(path.dirname(link), { recursive: true })
  await symlink(outside, link, "junction")
  expect((await createSpace({ name: "shop", cwd: link })).json()).toEqual({ error: "outside_workspace" })
  expect(engine.workspaceCreates).toEqual([])
})

test("every agent in a Got6 space gets its own worktree and a cleanup record, without asking", async () => {
  const home = await gitRepo(path.join(root, "projects", "alpha"))
  await spaceHomes.set(ALPHA, home)
  const res = await startAgent({ name: "fresh", kind: KIND, worktree: false })
  expect(res.statusCode).toBe(201)
  expect(engine.creates).toEqual([["w1", home, "fresh"]])
  expect(engine.starts).toEqual([["fresh", KIND, "w1:p9", adapterFor(KIND)?.worktreeArgs?.("fresh")]])
  expect(prepares).toEqual([{ repo: home, branch: adapterFor(KIND)?.worktreeBranch?.("fresh") }])
  expect(records.find({ paneId: "w1:p9", name: "fresh" })?.repo).toBe(home)
})

test("in a Got6 space a name that can't be a branch is 400 bad_name", async () => {
  await spaceHomes.set(ALPHA, await gitRepo(path.join(root, "projects", "alpha")))
  const res = await startAgent({ name: "fix.lock", kind: KIND })
  expect(res.statusCode).toBe(400)
  expect(res.json()).toEqual({ error: "bad_name" })
  expect(engine.creates).toHaveLength(0)
})

test("an existing space whose home is outside Got6's folder starts agents in its home, no worktree", async () => {
  const home = await gitRepo(path.join(dir, "work", "shop"))
  await spaceHomes.set(ALPHA, home)
  expect((await startAgent({ name: "fresh", kind: KIND })).statusCode).toBe(201)
  expect(engine.creates).toEqual([["w1", home, "fresh"]])
  expect(engine.starts).toEqual([["fresh", KIND, "w1:p9"]])
  expect(prepares).toEqual([])
})

test("an existing space outside Got6's folder still gets a worktree when asked", async () => {
  const home = await gitRepo(path.join(dir, "work", "shop"))
  await spaceHomes.set(ALPHA, home)
  expect((await startAgent({ name: "fresh", kind: KIND, worktree: true })).statusCode).toBe(201)
  expect(engine.starts).toEqual([["fresh", KIND, "w1:p9", adapterFor(KIND)?.worktreeArgs?.("fresh")]])
})

test("a space made in the engine, with no home, starts agents where its agents work, no worktree", async () => {
  const work = await gitRepo(path.join(dir, "work", "alpha"))
  await app.close()
  await setup({
    spaces: [ALPHA],
    agents: [{ paneId: "w1:p1", tabId: "w1:t1", workspaceId: "w1", name: "alpha", agentType: KIND, status: "idle", sessionId: null, cwd: work }],
  })
  expect((await startAgent({ name: "fresh", kind: KIND })).statusCode).toBe(201)
  expect(engine.creates).toEqual([["w1", work, "fresh"]])
  expect(engine.starts).toEqual([["fresh", KIND, "w1:p9"]])
})

test("a space made in the engine with no agents and no home is 400 no_folder", async () => {
  await app.close()
  await setup({ spaces: [ALPHA], agents: [] })
  const res = await startAgent({ name: "fresh", kind: KIND })
  expect(res.statusCode).toBe(400)
  expect(res.json()).toEqual({ error: "no_folder" })
})

// Spaces as folders

test("a new space without a folder is a plain folder with SPACE.md, no git", async () => {
  const res = await createSpace({ name: "Shop Front" })
  expect(res.statusCode).toBe(201)
  const folder = path.join(root, "spaces", "shop-front")
  expect(engine.workspaceCreates).toEqual([["Shop Front", folder]])
  expect(await readdir(folder)).toEqual(["SPACE.md"])
  expect(gitCalls).toEqual([])
  expect(spaceHomes.get({ id: "w7", label: "Shop Front" })).toBe(folder)
})

test("a new space lets the lead message its agents; an existing unset one is on too, an opt-out stays", async () => {
  await spaceHomes.set(ALPHA, path.join(root, "projects", "alpha"))
  expect((await createSpace({ name: "Shop Front" })).statusCode).toBe(201)
  expect(spaceHomes.leadMessages({ id: "w7", label: "Shop Front" })).toBe(true)
  expect(spaceHomes.leadMessages(ALPHA)).toBe(true)
  await spaceHomes.setLeadMessages(ALPHA, false)
  expect(spaceHomes.leadMessages(ALPHA)).toBe(false)
})

test("a second space with a name that slugs the same gets its own folder", async () => {
  expect((await createSpace({ name: "shop" })).statusCode).toBe(201)
  engine.workspaceResult = { ok: true, workspaceId: "w8" }
  expect((await createSpace({ name: "Shop." })).statusCode).toBe(201)
  expect(engine.workspaceCreates.map(([, cwd]) => cwd)).toEqual([path.join(root, "spaces", "shop"), path.join(root, "spaces", "shop-2")])
})

test("a failed engine create removes the new space folder", async () => {
  engine.workspaceResult = { ok: false, detail: "nope" }
  expect((await createSpace({ name: "garden" })).statusCode).toBe(502)
  expect(await readdir(path.join(root, "spaces"))).toEqual([])
})

test("a space from a repo is made as given", async () => {
  const clone = await gitRepo(path.join(root, "acme", "shop"))
  expect((await createSpace({ name: "shop", cwd: clone })).statusCode).toBe(201)
  expect(engine.workspaceCreates).toEqual([["shop", clone]])
  expect(spaceHomes.leadMessages({ id: "w7", label: "shop" })).toBe(true)
})

test("an agent in a plain-folder space starts in the folder, no worktree and no record", async () => {
  const folder = path.join(root, "spaces", "alpha")
  await mkdir(folder, { recursive: true })
  await spaceHomes.set(ALPHA, folder)
  const res = await startAgent({ name: "fresh", kind: KIND })
  expect(res.statusCode).toBe(201)
  expect(engine.creates).toEqual([["w1", folder, "fresh"]])
  expect(engine.starts).toEqual([["fresh", KIND, "w1:p9"]])
  expect(prepares).toEqual([])
  expect(records.find({ paneId: "w1:p9", name: "fresh" })).toBeNull()
})

test("a git clone under spaces/ (a GitHub org named spaces) still gets a worktree", async () => {
  const clone = await gitRepo(path.join(root, "spaces", "alpha"))
  await spaceHomes.set(ALPHA, clone)
  expect((await startAgent({ name: "fresh", kind: KIND })).statusCode).toBe(201)
  expect(engine.starts).toEqual([["fresh", KIND, "w1:p9", adapterFor(KIND)?.worktreeArgs?.("fresh")]])
})

test("the state marks plain-folder spaces, not as managed, and has no beta flag", async () => {
  const folder = path.join(root, "spaces", "alpha")
  await mkdir(folder, { recursive: true })
  await spaceHomes.set(ALPHA, folder)
  await app.close()
  await setup({ spaces: [ALPHA], agents: [] })
  const off = (await app.inject({ method: "GET", url: "/api/state", headers: COOKIE })).json()
  expect(off.folderSpaces).toBeUndefined()
  expect(off.spaces[0]).toMatchObject({ id: "w1", folderSpace: true })
  expect(off.spaces[0].managed).toBeUndefined()
})
