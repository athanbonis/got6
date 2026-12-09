import { expect, test } from "vitest"
import { BRANCH_TYPES, branchCandidate, checkBranchName, MAX_BRANCH } from "../../src/shared/branchName.js"

test("a type and a lowercase short name make <type>/<name>", () => {
  expect(checkBranchName("feat", "news-feed-panel")).toEqual({ ok: true, branch: "feat/news-feed-panel" })
  for (const type of BRANCH_TYPES) expect(checkBranchName(type, "x1")).toEqual({ ok: true, branch: `${type}/x1` })
})

test("a ticket key may go first and keep its capitals", () => {
  expect(checkBranchName("feat", "ABC-123-news-feed")).toEqual({ ok: true, branch: "feat/ABC-123-news-feed" })
  expect(checkBranchName("fix", "ABC-123")).toEqual({ ok: true, branch: "fix/ABC-123" })
})

test("an unknown type is refused", () => {
  for (const type of ["feature", "Feat", "", "-x", "feat/x", 3, null]) expect(checkBranchName(type, "ok")).toEqual({ ok: false, error: "bad_type" })
})

test("names that are not lowercase words and dashes are refused, so none reads as a git option or bad ref", () => {
  const bad = ["", "-x", "x-", "a--b", "News", "a_b", "a.b", "a/b", "a b", "a..b", "x.lock", "abc-123-News", "ABC-x", "@{x}", "a\nb", "é", 5]
  for (const name of bad) expect(checkBranchName("feat", name)).toEqual({ ok: false, error: "bad_name" })
})

test("the whole branch is at most 50 characters", () => {
  const name = "a".repeat(MAX_BRANCH - "feat/".length)
  expect(checkBranchName("feat", name)).toEqual({ ok: true, branch: `feat/${name}` })
  expect(checkBranchName("feat", `${name}b`)).toEqual({ ok: false, error: "too_long" })
})

test("a clash adds -2, -3, cut to stay within 50 characters", () => {
  expect(branchCandidate("feat/news", 1)).toBe("feat/news")
  expect(branchCandidate("feat/news", 2)).toBe("feat/news-2")
  const long = `feat/${"a".repeat(40)}-${"b".repeat(4)}`
  expect(long.length).toBe(MAX_BRANCH)
  const next = branchCandidate(long, 3)
  expect(next.length).toBeLessThanOrEqual(MAX_BRANCH)
  expect(next.endsWith("-3")).toBe(true)
  expect(next.startsWith("feat/")).toBe(true)
  // Never a double dash where the cut met a dash.
  expect(branchCandidate(`feat/${"a".repeat(42)}-bbb`, 12)).toBe(`feat/${"a".repeat(42)}-12`)
})
