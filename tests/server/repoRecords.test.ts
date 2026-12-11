import path from "node:path"
import { expect, test } from "vitest"
import { createMemoryRepoRecords, MAX_ATTACHED, parseRepoFile, repoLabel } from "../../src/server/repos/repoRecords.js"

const ROOT = path.resolve("/work")
const API = path.join(ROOT, "api")
const WEB = path.join(ROOT, "web")

function ids(): () => string {
  let next = 0
  return () => `r-${(next++).toString(16).padStart(12, "0")}`
}

test("the same folder keeps one record; a later org/repo is added to it", async () => {
  const saved: string[] = []
  const repos = createMemoryRepoRecords(async (text) => void saved.push(text), undefined, ids())
  const first = await repos.ensure(API)
  expect(await repos.ensure(API)).toEqual(first)
  expect(await repos.ensure(API, "acme/api")).toEqual({ ...first, github: "acme/api" })
  expect(repos.get(first.id)).toEqual({ id: first.id, path: API, github: "acme/api" })
  expect(saved).toHaveLength(2)
})

test("attach, attach again, detach and forget a space", async () => {
  const repos = createMemoryRepoRecords(undefined, undefined, ids())
  const api = await repos.ensure(API)
  const web = await repos.ensure(WEB)
  expect(await repos.attach("s1", api.id)).toBe("attached")
  expect(await repos.attach("s1", api.id)).toBe("already")
  expect(await repos.attach("s1", web.id)).toBe("attached")
  expect(await repos.attach("s2", api.id)).toBe("attached")
  expect(repos.attached("s1").map((repo) => repo.path)).toEqual([API, WEB])
  expect(await repos.detach("s1", api.id)).toBe(true)
  expect(await repos.detach("s1", api.id)).toBe(false)
  expect(repos.attached("s1").map((repo) => repo.path)).toEqual([WEB])
  await repos.forgetSpace("s1")
  expect(repos.attached("s1")).toEqual([])
  expect(repos.attached("s2").map((repo) => repo.id)).toEqual([api.id])
})

test("a space holds at most MAX_ATTACHED repos", async () => {
  const repos = createMemoryRepoRecords(undefined, undefined, ids())
  for (let index = 0; index < MAX_ATTACHED; index++) expect(await repos.attach("s1", (await repos.ensure(path.join(ROOT, `r${index}`))).id)).toBe("attached")
  expect(await repos.attach("s1", (await repos.ensure(path.join(ROOT, "one-more"))).id)).toBe("too_many")
})

test("the setup command is per repo and an empty one is dropped", async () => {
  const repos = createMemoryRepoRecords(undefined, undefined, ids())
  const api = await repos.ensure(API)
  await repos.setSetup(api.id, "pnpm install")
  expect(repos.get(api.id)?.setup).toBe("pnpm install")
  await repos.setSetup(api.id, "")
  expect(repos.get(api.id)).toEqual({ id: api.id, path: API })
})

test("a failed save changes nothing", async () => {
  const repos = createMemoryRepoRecords(async () => {
    throw new Error("disk full")
  })
  await expect(repos.ensure(API)).rejects.toThrow("disk full")
  expect(repos.attached("s1")).toEqual([])
})

test("hand-edited entries that fail the checks are dropped", () => {
  const raw = JSON.stringify({
    repos: [
      { id: "r-000000000001", path: API, github: "acme/api", setup: "pnpm i" },
      { id: "bad", path: WEB },
      { id: "r-000000000002", path: "relative/path" },
      { id: "r-000000000003", path: WEB, github: "not a spec", setup: "a\nb" },
    ],
    spaces: [{ space: "s1", repos: ["r-000000000001", "nope", "r-000000000001"] }, { space: "", repos: [] }],
  })
  expect(parseRepoFile(raw)).toEqual({
    repos: [
      { id: "r-000000000001", path: API, github: "acme/api", setup: "pnpm i" },
      { id: "r-000000000003", path: WEB },
    ],
    spaces: [{ space: "s1", repos: ["r-000000000001"] }],
  })
  expect(parseRepoFile("not json")).toEqual({ repos: [], spaces: [] })
})

test("a repo's label is its GitHub name, else its folder name", () => {
  expect(repoLabel({ path: API, github: "acme/shop-api" })).toBe("shop-api")
  expect(repoLabel({ path: `${WEB}${path.sep}` })).toBe("web")
})
