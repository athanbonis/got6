import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import Fastify from "fastify"
import { afterEach, beforeEach, expect, test } from "vitest"
import type { EngineSnapshot } from "../../src/server/engine/engine.js"
import type { GhResult, GhRunner } from "../../src/server/core/gh.js"
import { LEAD_HEADER } from "../../src/server/core/leadHeader.js"
import { createCloneSources, recordedSource, createGhLogin, createNewRepoTrust, ownerOfRemote, ownerOfSource, repoOwnerTrusted, seedTrustedOrgs } from "../../src/server/repos/repoTrustPolicy.js"
import { registerRepoTrustRoutes } from "../../src/server/repos/repoTrustRoutes.js"
import { openSpaceHomes, trustedSpaceFolders, type SpaceHomes } from "../../src/server/spaces/spaceHomes.js"
import { MAX_TRUSTED_ORGS, openTrustedOrgs, TRUSTED_ORGS_FILE } from "../../src/server/repos/trustedOrgs.js"

let dir: string
beforeEach(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), "got6-repo-trust-policy-"))
})
afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

const facts = (owner: string | null, more: Partial<{ trustAll: boolean; ownLogin: string | null; trustedOrgs: string[] }> = {}) => ({ trustAll: false, owner, ownLogin: "ada-dev", trustedOrgs: ["acme"], ...more })

test("own repo, a trusted org, an unknown repo and the trust-all switch", () => {
  expect(repoOwnerTrusted(facts("ada-dev"))).toBe(true)
  expect(repoOwnerTrusted(facts("acme"))).toBe(true)
  expect(repoOwnerTrusted(facts("stranger"))).toBe(false)
  expect(repoOwnerTrusted(facts("stranger", { trustAll: true }))).toBe(true)
  expect(repoOwnerTrusted(facts(null, { trustAll: true }))).toBe(true)
})

test("names match case-blind and whole; no login or no owner counts as nothing", () => {
  expect(repoOwnerTrusted(facts("ACME"))).toBe(true)
  expect(repoOwnerTrusted(facts("Ada-Dev"))).toBe(true)
  expect(repoOwnerTrusted(facts("acme-evil"))).toBe(false)
  expect(repoOwnerTrusted(facts("acm"))).toBe(false)
  expect(repoOwnerTrusted(facts("ada-dev-x"))).toBe(false)
  expect(repoOwnerTrusted(facts("ada-dev", { ownLogin: null }))).toBe(false)
  expect(repoOwnerTrusted(facts(null))).toBe(false)
  expect(repoOwnerTrusted(facts("x", { ownLogin: null, trustedOrgs: [] }))).toBe(false)
})

test("the owner comes only from a github.com remote, https or ssh", () => {
  expect(ownerOfRemote("https://github.com/Acme/api.git")).toBe("Acme")
  expect(ownerOfRemote("https://github.com/acme/api")).toBe("acme")
  expect(ownerOfRemote("https://github.com/acme/api/")).toBe("acme")
  expect(ownerOfRemote("git@github.com:acme/api.git")).toBe("acme")
  expect(ownerOfRemote("ssh://git@github.com/acme/api.git")).toBe("acme")
  expect(ownerOfRemote("  https://GitHub.com/acme/api\n")).toBe("acme")
})

test("other hosts, look-alike hosts and odd remotes have no owner", () => {
  for (const remote of [
    "https://github.example.com/acme/api.git",
    "git@github.example.com:acme/api.git",
    "https://github.com.evil.io/acme/api",
    "https://evil.io/github.com/acme/api",
    "https://www.github.com/acme/api",
    "http://github.com/acme/api",
    "git://github.com/acme/api",
    "https://token@github.com/acme/api",
    "https://github.com/acme/api/tree/main",
    "https://github.com/-acme/api",
    "https://github.com/ac..me/api",
    "https://github.com/acme",
    "C:/code/acme/api",
    "",
  ])
    expect(ownerOfRemote(remote), remote).toBeNull()
})

const answer = (result: Partial<GhResult>): GhResult => ({ code: 0, stdout: "", stderr: "", missing: false, ...result })

test("the gh login: asked of github.com, checked, kept a while; a failure or timeout gives none", async () => {
  const calls: string[][] = []
  let reply: GhResult = answer({ stdout: "ada-dev\n" })
  const gh: GhRunner = async (args) => {
    calls.push(args)
    return reply
  }
  let clock = 0
  const login = createGhLogin(gh, { now: () => clock })
  expect(await login()).toBe("ada-dev")
  expect(calls[0]).toEqual(["api", "--hostname", "github.com", "user", "--jq", ".login"])
  reply = answer({ stdout: "other\n" })
  expect(await login()).toBe("ada-dev")
  expect(calls).toHaveLength(1)
  clock = 10 * 60 * 1000
  expect(await login()).toBe("other")

  for (const bad of [answer({ code: 1, stderr: "not logged in" }), answer({ code: 1, missing: true }), answer({ stdout: "" }), answer({ stdout: "two\nlines" }), answer({ stdout: "-evil" }), answer({ stdout: "x".repeat(60) })]) {
    const fresh = createGhLogin(async () => bad)
    expect(await fresh()).toBeNull()
  }
  expect(await createGhLogin(null)()).toBeNull()
  expect(await createGhLogin(async () => Promise.reject(new Error("boom")))()).toBeNull()
  const slow = createGhLogin(() => new Promise<GhResult>(() => undefined), { timeoutMs: 5 })
  expect(await slow()).toBeNull()
})

test("a failed login is not asked again at once", async () => {
  let calls = 0
  let clock = 0
  const login = createGhLogin(
    async () => {
      calls += 1
      return answer({ code: 1 })
    },
    { now: () => clock },
  )
  await login()
  await login()
  expect(calls).toBe(1)
  clock = 61_000
  await login()
  expect(calls).toBe(2)
})

function policy(more: Partial<{ trustAll: boolean; orgs: string[]; login: string | null }> = {}) {
  const asked: string[] = []
  const trust = createNewRepoTrust({
    trustAll: () => more.trustAll ?? false,
    trustedOrgs: () => more.orgs ?? [],
    ownLogin: async () => {
      asked.push("login")
      return more.login === undefined ? "ada-dev" : more.login
    },
  })
  return { trust, asked }
}

test("a new clone is trusted for its own login or a trusted org, and gh is asked only when needed", async () => {
  const known = policy({ orgs: ["ACME"] })
  expect(await known.trust.trusted("acme/api")).toBe(true)
  expect(known.asked).toEqual([])

  const own = policy()
  expect(await own.trust.trusted("ada-dev/notes")).toBe(true)
  expect(own.asked).toEqual(["login"])

  expect(await policy().trust.trusted("acme/api")).toBe(false)
  expect(await policy({ login: null }).trust.trusted("ada-dev/notes")).toBe(false)
  expect(await policy({ orgs: ["acme"] }).trust.trusted("not a source")).toBe(false)
  // No recorded source: never trusted by owner or org.
  expect(await policy({ orgs: ["acme"] }).trust.trusted(null)).toBe(false)

  const all = policy({ trustAll: true })
  expect(await all.trust.trusted(null)).toBe(true)
  expect(all.asked).toEqual([])
})

test("clone sources: recorded per folder, case-blind on Windows only", () => {
  const win = createCloneSources("win32")
  win.record("C:/g/Acme/api", { org: "Acme", repo: "api" })
  expect(win.of("c:/g/acme/api")).toBe("Acme/api")
  expect(win.of("C:/g/acme/other")).toBeNull()
  const linux = createCloneSources("linux")
  linux.record("/g/Acme/api", { org: "Acme", repo: "api" })
  expect(linux.of("/g/Acme/api/")).toBe("Acme/api")
  expect(linux.of("/g/acme/api")).toBeNull()
  expect(ownerOfSource("Acme/api")).toBe("Acme")
  expect(ownerOfSource(null)).toBeNull()
  expect(ownerOfSource("https://evil.io/x")).toBeNull()
})

test("a space's source is kept on disk, kept across a re-save of the same folder, dropped for another folder", async () => {
  const homes = await openSpaceHomes(dir)
  const space = { id: "w1", label: "api" }
  await homes.set(space, "C:/g/acme/api", true, true, "Acme/api")
  expect((await openSpaceHomes(dir)).source(space)).toBe("Acme/api")
  await homes.set(space, "C:/g/acme/api")
  expect(homes.source(space)).toBe("Acme/api")
  await homes.set(space, "C:/g/other")
  expect(homes.source(space)).toBeNull()
  await writeFile(path.join(dir, "spaces.json"), JSON.stringify([{ workspaceId: "w1", label: "api", path: "C:/g/x", source: "not/a/valid/source" }]))
  expect((await openSpaceHomes(dir)).source(space)).toBeNull()
})

test("the org list: checked names, no doubles, removable, kept on disk", async () => {
  const orgs = await openTrustedOrgs(dir)
  expect(orgs.list()).toEqual([])
  expect(await orgs.add("Acme")).toBe("done")
  expect(await orgs.add("acme")).toBe("already")
  expect(await orgs.add("acme-evil")).toBe("done")
  expect(await orgs.add("bad name")).toBe("bad")
  expect(await orgs.add("-x")).toBe("bad")
  expect(orgs.has("ACME")).toBe(true)
  expect(orgs.has("acm")).toBe(false)
  expect(await orgs.remove("ACME")).toBe(true)
  expect(await orgs.remove("acme")).toBe(false)
  expect((await openTrustedOrgs(dir)).list()).toEqual(["acme-evil"])
})

test("the org list ignores junk on disk and has a cap", async () => {
  await writeFile(path.join(dir, TRUSTED_ORGS_FILE), JSON.stringify({ orgs: ["acme", "bad name", 3, "ACME"], seeded: true }))
  const orgs = await openTrustedOrgs(dir)
  expect(orgs.list()).toEqual(["acme"])
  expect(orgs.seeded()).toBe(true)
  await writeFile(path.join(dir, TRUSTED_ORGS_FILE), "{not json")
  expect((await openTrustedOrgs(dir)).list()).toEqual([])
  const full = await openTrustedOrgs(dir)
  for (let index = 0; index < MAX_TRUSTED_ORGS; index += 1) await full.add(`org${index}`)
  expect(await full.add("one-more")).toBe("full")
})

test("seeded once from trusted spaces' github remotes; untrusted spaces and other hosts are left out", async () => {
  const homes = await openSpaceHomes(dir)
  await homes.set({ id: "w1", label: "api" }, "C:/g/AcmeCorp/api")
  await homes.set({ id: "w2", label: "evil" }, "C:/g/evil/tool", true, true)
  await homes.set({ id: "w3", label: "corp" }, "C:/g/corp/app")
  await homes.set({ id: "w4", label: "notes" }, "C:/g/notes")
  const folders = await trustedSpaceFolders(dir)
  expect(folders.sort()).toEqual(["C:/g/AcmeCorp/api", "C:/g/corp/app", "C:/g/notes"])
  const remotes: Record<string, string> = { "C:/g/AcmeCorp/api": "https://github.com/AcmeCorp/api.git", "C:/g/evil/tool": "https://github.com/evil/tool", "C:/g/corp/app": "https://git.corp.example/corp/app" }
  const orgs = await openTrustedOrgs(dir)
  const remoteOf = async (folder: string) => remotes[folder] ?? null
  await seedTrustedOrgs({ orgs, folders, remoteOf })
  expect(orgs.list()).toEqual(["AcmeCorp"])
  expect(orgs.seeded()).toBe(true)
  await orgs.remove("AcmeCorp")
  await seedTrustedOrgs({ orgs, folders, remoteOf })
  expect(orgs.list()).toEqual([])
  expect(JSON.parse(await readFile(path.join(dir, TRUSTED_ORGS_FILE), "utf8"))).toEqual({ orgs: [], seeded: true })
})

const SNAP: EngineSnapshot = { spaces: [{ id: "w1", label: "api" }, { id: "w2", label: "plain" }], agents: [] }

async function trustApp() {
  const homes = await openSpaceHomes(dir)
  const orgs = await openTrustedOrgs(dir)
  await homes.set(SNAP.spaces[0]!, "C:/g/acme/api", true, true, "Acme/api")
  await homes.set(SNAP.spaces[1]!, "C:/g/plain", true, true)
  const app = Fastify()
  registerRepoTrustRoutes(app, { poller: { current: () => SNAP }, withFreshSnapshot: async (_reply, change) => change(SNAP), spaceHomes: homes, orgs })
  await app.ready()
  return { app, homes, orgs }
}

test("a space shows its repo's owner, and \"trust everything from\" adds it and trusts the space", async () => {
  const { app, homes, orgs } = await trustApp()
  expect((await app.inject({ method: "GET", url: "/api/spaces/w1/repo-trust" })).json()).toEqual({ on: false, org: "Acme", also: [] })
  expect((await app.inject({ method: "GET", url: "/api/spaces/w2/repo-trust" })).json()).toEqual({ on: false, org: null, also: [] })
  expect((await app.inject({ method: "POST", url: "/api/spaces/w1/trust-org", headers: { [LEAD_HEADER]: "1" } })).statusCode).toBe(403)
  expect(orgs.list()).toEqual([])
  const done = await app.inject({ method: "POST", url: "/api/spaces/w1/trust-org" })
  expect(done.statusCode).toBe(200)
  expect(done.json()).toEqual({ org: "Acme" })
  expect(orgs.list()).toEqual(["Acme"])
  expect(homes.trusted(SNAP.spaces[0]!)).toBe(true)
  expect((await app.inject({ method: "POST", url: "/api/spaces/w2/trust-org" })).statusCode).toBe(409)
  expect(homes.trusted(SNAP.spaces[1]!)).toBe(false)
  expect((await app.inject({ method: "POST", url: "/api/spaces/nope/trust-org" })).statusCode).toBe(404)
  await app.close()
})

test("the trusted org list: read, and removed only by the owner with a valid name", async () => {
  const { app, homes, orgs } = await trustApp()
  await orgs.add("acme")
  await homes.setTrusted(SNAP.spaces[0]!, true)
  expect((await app.inject({ method: "GET", url: "/api/trusted-orgs" })).json()).toEqual({ orgs: ["acme"] })
  expect((await app.inject({ method: "DELETE", url: "/api/trusted-orgs/acme", headers: { [LEAD_HEADER]: "1" } })).statusCode).toBe(403)
  expect((await app.inject({ method: "DELETE", url: "/api/trusted-orgs/bad%20name" })).statusCode).toBe(400)
  expect((await app.inject({ method: "DELETE", url: `/api/trusted-orgs/${"x".repeat(60)}` })).statusCode).toBe(400)
  expect((await app.inject({ method: "DELETE", url: "/api/trusted-orgs/other" })).statusCode).toBe(404)
  expect((await app.inject({ method: "DELETE", url: "/api/trusted-orgs/ACME" })).statusCode).toBe(204)
  expect(orgs.list()).toEqual([])
  // Removing an org leaves its spaces as they are.
  expect(homes.trusted(SNAP.spaces[0]!)).toBe(true)
  await app.close()
})

test("\"trust everything from\" also trusts the org's other untrusted spaces, and only those", async () => {
  const spaces = [{ id: "a", label: "api" }, { id: "b", label: "web" }, { id: "c", label: "fake" }, { id: "d", label: "bare" }, { id: "e", label: "other" }, { id: "f", label: "broken" }]
  const snap: EngineSnapshot = { spaces, agents: [] }
  const homes = await openSpaceHomes(dir)
  const orgs = await openTrustedOrgs(dir)
  const sources: Record<string, string> = { a: "Acme/api", b: "acme/web", c: "acme-evil/fake", e: "other/x" }
  for (const space of spaces) await homes.set(space, `C:/g/${space.id}`, true, true, sources[space.id] ?? null)
  const app = Fastify()
  registerRepoTrustRoutes(app, { poller: { current: () => snap }, withFreshSnapshot: async (_reply, change) => change(snap), spaceHomes: homes, orgs })
  await app.ready()
  // The confirm step names the spaces it will trust too.
  expect((await app.inject({ method: "GET", url: "/api/spaces/a/repo-trust" })).json()).toEqual({ on: false, org: "Acme", also: ["web"] })
  expect((await app.inject({ method: "POST", url: "/api/spaces/a/trust-org" })).statusCode).toBe(200)
  expect(spaces.map((space) => homes.trusted(space))).toEqual([true, true, false, false, false, false])
  await app.close()
})

test("a failed save while trusting the org's spaces is a save_failed", async () => {
  const snap: EngineSnapshot = { spaces: [{ id: "a", label: "api" }, { id: "b", label: "web" }], agents: [] }
  const homes = await openSpaceHomes(dir)
  const orgs = await openTrustedOrgs(dir)
  for (const space of snap.spaces) await homes.set(space, `C:/g/${space.id}`, true, true, `acme/${space.id}`)
  const app = Fastify()
  const setTrusted = homes.setTrusted
  registerRepoTrustRoutes(app, {
    poller: { current: () => snap },
    withFreshSnapshot: async (_reply, change) => change(snap),
    spaceHomes: { trusted: homes.trusted, source: homes.source, setTrusted: async (space, on) => (space.id === "b" ? Promise.reject(new Error("disk")) : setTrusted(space, on)) },
    orgs,
  })
  await app.ready()
  expect((await app.inject({ method: "POST", url: "/api/spaces/a/trust-org" })).statusCode).toBe(500)
  await app.close()
})

async function orgApp(snap: EngineSnapshot, homes: SpaceHomes) {
  const orgs = await openTrustedOrgs(dir)
  const app = Fastify()
  registerRepoTrustRoutes(app, { poller: { current: () => snap }, withFreshSnapshot: async (_reply, change) => change(snap), spaceHomes: homes, orgs })
  await app.ready()
  return { app, orgs }
}

test("a space with no recorded source has no org and is never trusted through one", async () => {
  const snap: EngineSnapshot = { spaces: [{ id: "a", label: "api" }, { id: "b", label: "spoof" }], agents: [] }
  const homes = await openSpaceHomes(dir)
  await homes.set(snap.spaces[0]!, "C:/g/acme/api", true, true, "acme/api")
  // Its folder's remote may say acme; only a recorded source counts.
  await homes.set(snap.spaces[1]!, "C:/g/evil/tool", true, true)
  const { app, orgs } = await orgApp(snap, homes)
  expect((await app.inject({ method: "GET", url: "/api/spaces/b/repo-trust" })).json()).toEqual({ on: false, org: null, also: [] })
  expect((await app.inject({ method: "POST", url: "/api/spaces/b/trust-org" })).json()).toEqual({ error: "no_org" })
  expect((await app.inject({ method: "POST", url: "/api/spaces/a/trust-org" })).statusCode).toBe(200)
  expect(orgs.list()).toEqual(["acme"])
  expect(homes.trusted(snap.spaces[1]!)).toBe(false)
  // "Trust this repo" still works for it.
  expect((await app.inject({ method: "PUT", url: "/api/spaces/b/repo-trust", payload: { on: true } })).statusCode).toBe(204)
  expect(homes.trusted(snap.spaces[1]!)).toBe(true)
  await app.close()
})

test("after the upgrade a space already trusted without a record stays trusted", async () => {
  const snap: EngineSnapshot = { spaces: [{ id: "old", label: "old" }, { id: "new", label: "new" }], agents: [] }
  await writeFile(path.join(dir, "spaces.json"), JSON.stringify([{ workspaceId: "old", label: "old", path: "C:/g/acme/old" }]))
  const homes = await openSpaceHomes(dir)
  expect(homes.trusted(snap.spaces[0]!)).toBe(true)
  expect(homes.source(snap.spaces[0]!)).toBeNull()
  await homes.set(snap.spaces[1]!, "C:/g/acme/new", true, true, "acme/new")
  const { app } = await orgApp(snap, homes)
  expect((await app.inject({ method: "GET", url: "/api/spaces/old/repo-trust" })).json()).toEqual({ on: true, org: null, also: [] })
  expect((await app.inject({ method: "POST", url: "/api/spaces/new/trust-org" })).statusCode).toBe(200)
  expect(homes.trusted(snap.spaces[0]!)).toBe(true)
  expect((await openSpaceHomes(dir)).trusted(snap.spaces[0]!)).toBe(true)
  await app.close()
})

test("recordedSource: the record's github for that folder; none, or no github, is no source", () => {
  const records = [{ path: "/g/acme/api", github: "Acme/Api" }, { path: "/g/local" }]
  expect(recordedSource(records, "/g/acme/api", "linux")).toBe("Acme/Api")
  expect(recordedSource(records, "/g/acme/api/../api", "linux")).toBe("Acme/Api")
  expect(recordedSource(records, "/g/local", "linux")).toBeNull()
  expect(recordedSource(records, "/g/other", "linux")).toBeNull()
  expect(recordedSource([{ path: "C:\\G\\acme\\api", github: "acme/api" }], "c:\\g\\ACME\\api", "win32")).toBe("acme/api")
  expect(recordedSource([{ path: "/g/x", github: "not a repo" }], "/g/x", "linux")).toBeNull()
})
