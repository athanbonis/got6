import { mkdir, mkdtemp, rm, symlink } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { afterEach, beforeEach, expect, test } from "vitest"
import { repoStanding, type StandingFacts, type StandingSpace } from "../../src/server/lead/repoStanding.js"

let dir: string
let repo: string

beforeEach(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), "got6-standing-"))
  repo = path.join(dir, "repo")
  await mkdir(repo)
})
afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

const space = (patch: Partial<StandingSpace> = {}): StandingSpace => ({ id: "s1", home: null, extraRepos: [], trusted: true, mode: "auto", source: null, ...patch })
const facts = (spaces: StandingSpace[], records: StandingFacts["records"] extends () => infer R ? R : never = [], sourceTrusted = async () => true): StandingFacts => ({ spaces: () => spaces, records: () => records, sourceTrusted })

test("no space and no record for the repo: unknown, so null", async () => {
  expect(await repoStanding(repo, facts([space({ home: path.join(dir, "other") })]))).toBeNull()
})

test("a trusted space that has it as its home: trusted, with the space's mode", async () => {
  expect(await repoStanding(repo, facts([space({ home: repo, mode: "edits" })]))).toMatchObject({ trusted: true, mode: "edits" })
})

test("one owning space that does not trust it makes it untrusted, and the strictest mode wins", async () => {
  const spaces = [space({ home: repo, mode: "auto" }), space({ id: "s2", extraRepos: [repo], trusted: false, mode: "ask" })]
  expect(await repoStanding(repo, facts(spaces))).toMatchObject({ trusted: false, mode: "ask" })
})

test("a record with a source whose owner is not trusted: untrusted; a failing check is null", async () => {
  const records = [{ path: repo, github: "acme/garden", users: ["s1"] }]
  expect(await repoStanding(repo, facts([space()], records, async () => false))).toMatchObject({ trusted: false, mode: "auto" })
  expect(await repoStanding(repo, facts([space()], records, async () => { throw new Error("x") }))).toBeNull()
  expect(await repoStanding(repo, facts([space()], records))).toMatchObject({ trusted: true, mode: "auto" })
})

test("a record with no space still counts as known", async () => {
  expect(await repoStanding(repo, facts([], [{ path: repo, users: [] }]))).toMatchObject({ trusted: true, mode: "auto" })
})

test("a symlink to the repo is the same repo", async () => {
  if (process.platform === "win32") return
  const link = path.join(dir, "link")
  await symlink(repo, link)
  expect(await repoStanding(link, facts([space({ home: repo, trusted: false })]))).toMatchObject({ trusted: false, mode: "auto" })
  expect(await repoStanding(repo, facts([space({ home: link })]))).toMatchObject({ trusted: true, mode: "auto" })
})

test("the source: from the space alone, from a record alone, or both when they agree (case does not matter)", async () => {
  const home = space({ home: repo, source: "acme/garden" })
  expect((await repoStanding(repo, facts([home])))?.source).toBe("acme/garden")
  expect((await repoStanding(repo, facts([space()], [{ path: repo, github: "acme/garden", users: ["s1"] }])))?.source).toBe("acme/garden")
  expect((await repoStanding(repo, facts([home], [{ path: repo, github: "ACME/Garden", users: ["s1"] }])))?.source?.toLowerCase()).toBe("acme/garden")
  // One that names none does not disagree.
  expect((await repoStanding(repo, facts([home, space({ id: "s2", home: repo })], [{ path: repo, users: [] }])))?.source).toBe("acme/garden")
})

test("no source anywhere, two that differ, or one that can't be read: no source", async () => {
  const home = space({ home: repo, source: "acme/garden" })
  expect(await repoStanding(repo, facts([space({ home: repo })]))).toEqual({ trusted: true, mode: "auto", source: null })
  expect((await repoStanding(repo, facts([home], [{ path: repo, github: "acme/other", users: ["s1"] }])))?.source).toBeNull()
  expect((await repoStanding(repo, facts([home, space({ id: "s2", home: repo, source: "acme/other" })])))?.source).toBeNull()
  expect((await repoStanding(repo, facts([home], [{ path: repo, github: "not a repo", users: [] }])))?.source).toBeNull()
})

test("a space's source is its home folder's: never given to an extra repo, but still has to be trusted", async () => {
  const other = space({ home: path.join(dir, "other"), extraRepos: [repo], source: "acme/other" })
  expect(await repoStanding(repo, facts([other]))).toEqual({ trusted: true, mode: "auto", source: null })
  expect((await repoStanding(repo, facts([other], [{ path: repo, github: "acme/garden", users: ["s1"] }])))?.source).toBe("acme/garden")
  expect(await repoStanding(repo, facts([other], [], async () => false))).toEqual({ trusted: false, mode: "auto", source: null })
})
