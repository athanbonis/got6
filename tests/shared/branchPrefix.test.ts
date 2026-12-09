import { expect, test } from "vitest"
import { MAX_PREFIX, checkPrefix, prefixedBranch, prefixedFolderName, slugPrefix, uniquePrefix } from "../../src/shared/branchPrefix.js"
import { MAX_BRANCH } from "../../src/shared/branchName.js"

test("a prefix is a short lowercase slug of the space name", () => {
  expect(slugPrefix("Billing")).toBe("billing")
  expect(slugPrefix("Docs site!")).toBe("docs-site")
  expect(slugPrefix("A very long space name indeed").length).toBeLessThanOrEqual(MAX_PREFIX)
  expect(slugPrefix("A very long space name indeed")).not.toMatch(/-$/)
  expect(slugPrefix("???")).toBe("space")
})

test("a clash gets -2, -3, within the cap", () => {
  expect(uniquePrefix("billing", ["docs"])).toBe("billing")
  expect(uniquePrefix("billing", ["billing"])).toBe("billing-2")
  expect(uniquePrefix("billing", ["billing", "billing-2"])).toBe("billing-3")
  expect(uniquePrefix("abcdefghijkl", ["abcdefghijkl"])).toBe("abcdefghij-2")
})

test("an edited prefix is checked", () => {
  expect(checkPrefix("Billing", [])).toEqual({ ok: true, prefix: "billing" })
  expect(checkPrefix("bad/one", [])).toEqual({ ok: false, error: "bad_prefix" })
  expect(checkPrefix("", [])).toEqual({ ok: false, error: "bad_prefix" })
  expect(checkPrefix("-x", [])).toEqual({ ok: false, error: "bad_prefix" })
  expect(checkPrefix("thirteen-char", [])).toEqual({ ok: false, error: "bad_prefix" })
  expect(checkPrefix("docs", ["docs"])).toEqual({ ok: false, error: "prefix_taken" })
})

test("the branch is prefix/type/name within 50 characters", () => {
  expect(prefixedBranch("billing", "feat/invoice-export", [])).toEqual({ ok: true, branch: "billing/feat/invoice-export" })
  expect(prefixedBranch("billing", `feat/${"a".repeat(45)}`, [])).toEqual({ ok: false, error: "too_long" })
  const ok = prefixedBranch("billing", `feat/${"a".repeat(30)}`, [])
  expect(ok.ok && ok.branch.length <= MAX_BRANCH).toBe(true)
})

test("a branch named exactly the prefix makes it join with a dash", () => {
  expect(prefixedBranch("billing", "feat/x", ["billing"])).toEqual({ ok: true, branch: "billing-feat/x" })
  expect(prefixedBranch("billing", "feat/x", ["main", "billing-feat/y"])).toEqual({ ok: true, branch: "billing/feat/x" })
})

test("worktree folders carry the prefix, so equal agent names never meet", () => {
  expect(prefixedFolderName("billing", "ada")).toBe("billing-ada")
  expect(prefixedFolderName("docs", "ada")).toBe("docs-ada")
})
