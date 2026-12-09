import { expect, test } from "vitest"
import { appendExtraRepo, checkExtraRepos, isRepoSpecEntry, MAX_EXTRA_REPOS } from "../../src/shared/extraRepos.js"

test("absolute local paths are kept, trimmed", () => {
  expect(checkExtraRepos({ repos: [" C:\\code\\api ", "/home/ada/web"] })).toEqual({ ok: true, repos: ["C:\\code\\api", "/home/ada/web"] })
  expect(checkExtraRepos({ repos: [] })).toEqual({ ok: true, repos: [] })
})

test("a GitHub org/repo or URL is kept as written, for the server to clone", () => {
  expect(checkExtraRepos({ repos: ["acme/api", " https://github.com/acme/web.git "] })).toEqual({ ok: true, repos: ["acme/api", "https://github.com/acme/web.git"] })
  expect(checkExtraRepos({ repos: ["acme/api", "ACME/API"] })).toEqual({ ok: false, error: "duplicate", index: 1 })
  expect(isRepoSpecEntry("acme/api")).toBe(true)
  expect(isRepoSpecEntry("C:/acme/api")).toBe(false)
  expect(isRepoSpecEntry("/acme/api")).toBe(false)
})

test("relative, network, empty or odd paths are refused with their index", () => {
  expect(checkExtraRepos({ repos: ["C:/a", "./api"] })).toEqual({ ok: false, error: "bad_path", index: 1 })
  expect(checkExtraRepos({ repos: ["code\\api"] })).toMatchObject({ error: "bad_path" })
  expect(checkExtraRepos({ repos: ["a/b/c"] })).toMatchObject({ error: "bad_path" })
  expect(checkExtraRepos({ repos: ["\\\\server\\share"] })).toMatchObject({ error: "bad_path" })
  expect(checkExtraRepos({ repos: ["//server/share"] })).toMatchObject({ error: "bad_path" })
  for (const share of ["/\\host\\share", "\\/host", "//host", "\\\\host"]) expect(checkExtraRepos({ repos: [share] })).toEqual({ ok: false, error: "bad_path", index: 0 })
  expect(checkExtraRepos({ repos: [""] })).toMatchObject({ error: "bad_path" })
  expect(checkExtraRepos({ repos: ["C:/a\nb"] })).toMatchObject({ error: "bad_path" })
  expect(checkExtraRepos({ repos: [3] })).toMatchObject({ error: "bad_path" })
})

test("the same folder twice, too many, or a bad body are refused", () => {
  expect(checkExtraRepos({ repos: ["C:/a", "c:\\A\\"] })).toEqual({ ok: false, error: "duplicate", index: 1 })
  expect(checkExtraRepos({ repos: Array.from({ length: MAX_EXTRA_REPOS + 1 }, (_, i) => `C:/r${i}`) })).toEqual({ ok: false, error: "too_many" })
  expect(checkExtraRepos({})).toEqual({ ok: false, error: "bad_body" })
  expect(checkExtraRepos(null)).toEqual({ ok: false, error: "bad_body" })
})

test("appendExtraRepo adds one, leaves a repeat out and refuses a full list", () => {
  expect(appendExtraRepo(["C:/a"], "C:/b")).toEqual({ ok: true, repos: ["C:/a", "C:/b"], added: true })
  expect(appendExtraRepo(["C:/a"], "c:\\a\\")).toEqual({ ok: true, repos: ["C:/a"], added: false })
  const full = Array.from({ length: MAX_EXTRA_REPOS }, (_, index) => `C:/r${index}`)
  expect(appendExtraRepo(full, "C:/new")).toEqual({ ok: false, error: "too_many" })
  expect(appendExtraRepo(full, "C:/r1")).toMatchObject({ ok: true, added: false })
})
