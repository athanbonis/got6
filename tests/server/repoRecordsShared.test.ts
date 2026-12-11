import path from "node:path"
import { expect, test } from "vitest"
import { createMemoryRepoRecords, parseRepoFile } from "../../src/server/repos/repoRecords.js"

const ROOT = path.resolve("/work")
const API = path.join(ROOT, "api")
const WEB = path.join(ROOT, "web")

function ids(): () => string {
  let next = 0
  return () => `r-${(next++).toString(16).padStart(12, "0")}`
}

test("one org/repo is one record, whatever its case or folder", async () => {
  const repos = createMemoryRepoRecords(undefined, undefined, ids())
  const first = await repos.ensure(API, "acme/api")
  const again = await repos.ensure(path.join(ROOT, "elsewhere", "api"), "ACME/Api")
  expect(again.id).toBe(first.id)
  expect(repos.all()).toHaveLength(1)
  expect(repos.findGithub("acme/API")?.id).toBe(first.id)
  expect(repos.findGithub("acme/other")).toBeNull()
})

test("which spaces use a repo", async () => {
  const repos = createMemoryRepoRecords(undefined, undefined, ids())
  const api = await repos.ensure(API, "acme/api")
  await repos.attach("s1", api.id)
  await repos.attach("s2", api.id)
  expect(repos.users(api.id)).toEqual(["s1", "s2"])
  await repos.detach("s1", api.id)
  expect(repos.users(api.id)).toEqual(["s2"])
  expect(repos.get(api.id)).not.toBeNull()
})

test("fetchedAt is kept on the record", async () => {
  const repos = createMemoryRepoRecords(undefined, undefined, ids())
  const api = await repos.ensure(API, "acme/api")
  await repos.setFetched(api.id, 1234)
  expect(repos.get(api.id)?.fetchedAt).toBe(1234)
  const again = createMemoryRepoRecords(undefined, parseRepoFile(JSON.stringify({ repos: [repos.get(api.id)], spaces: [] })), ids())
  expect(again.get(api.id)?.fetchedAt).toBe(1234)
})

test("a space prefix survives detaching every repo and is saved per space", async () => {
  const saved: string[] = []
  const repos = createMemoryRepoRecords(async (text) => void saved.push(text), undefined, ids())
  const api = await repos.ensure(API, "acme/api")
  await repos.attach("s1", api.id)
  await repos.setPrefix("s1", "billing")
  await repos.detach("s1", api.id)
  expect(repos.prefixOf("s1")).toBe("billing")
  expect(repos.prefixes()).toEqual({ s1: "billing" })
  expect(parseRepoFile(saved.at(-1) ?? null).spaces).toEqual([{ space: "s1", repos: [], prefix: "billing" }])
})

test("merging a duplicate record repoints its spaces and drops it", async () => {
  const repos = createMemoryRepoRecords(undefined, undefined, ids())
  const keep = await repos.ensure(API, "acme/api")
  const dup = await repos.ensure(WEB)
  await repos.attach("s1", dup.id)
  await repos.attach("s2", keep.id)
  await repos.attach("s2", dup.id)
  await repos.merge(dup.id, keep.id)
  expect(repos.get(dup.id)).toBeNull()
  expect(repos.attached("s1").map((repo) => repo.id)).toEqual([keep.id])
  expect(repos.attached("s2").map((repo) => repo.id)).toEqual([keep.id])
})

test("old copies are listed until dismissed", async () => {
  const repos = createMemoryRepoRecords(undefined, undefined, ids())
  await repos.addOldCopy(WEB, 5)
  await repos.addOldCopy(WEB, 9)
  expect(repos.oldCopies()).toEqual([{ path: WEB, at: 5 }])
  await repos.dismissOldCopy(WEB)
  expect(repos.oldCopies()).toEqual([])
})
