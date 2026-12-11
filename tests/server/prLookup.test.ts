import { expect, test } from "vitest"
import { ghOutcome, ghPrArgs, isLookupBranch, isStale, originUrlOf, parsePrList } from "../../src/server/prs/prLookup.js"
import { isPrUrl, prUrl } from "../../src/shared/prUrl.js"

const SPEC = { org: "acme", repo: "shop" }
const ok = (stdout: string) => ({ code: 0, stdout, stderr: "", missing: false })

test("originUrlOf: the url of the origin remote only", () => {
  const config = [
    "[core]",
    "\turl = https://example.test/not-a-remote",
    '[remote "upstream"]',
    "\turl = https://github.com/other/shop.git",
    '[remote "origin"]',
    "\tfetch = +refs/heads/*:refs/remotes/origin/*",
    "\tURL = git@github.com:acme/shop.git ; a comment",
    '[branch "main"]',
    "\tremote = origin",
  ].join("\r\n")
  expect(originUrlOf(config)).toBe("git@github.com:acme/shop.git")
  expect(originUrlOf('[remote "origin"]\n  url = "https://github.com/acme/shop"\n')).toBe("https://github.com/acme/shop")
  expect(originUrlOf('[remote "Origin"]\n url = https://github.com/acme/shop\n')).toBeNull()
  expect(originUrlOf("[core]\n bare = false\n")).toBeNull()
})

test("isLookupBranch: plain branch names only", () => {
  expect(isLookupBranch("feat/cart")).toBe(true)
  expect(isLookupBranch("worktree-agent.1")).toBe(true)
  expect(isLookupBranch(null)).toBe(false)
  expect(isLookupBranch("-x")).toBe(false)
  expect(isLookupBranch("/abs")).toBe(false)
  expect(isLookupBranch("a..b")).toBe(false)
  expect(isLookupBranch("x.lock")).toBe(false)
  expect(isLookupBranch("has space")).toBe(false)
  expect(isLookupBranch("a;b")).toBe(false)
  // A detached HEAD shows as its short hash.
  expect(isLookupBranch("0123abc")).toBe(false)
})

test("ghPrArgs: one argument each, the branch never joined into another", () => {
  const args = ghPrArgs(SPEC, "feat/cart")
  expect(args.slice(0, 6)).toEqual(["pr", "list", "--repo", "acme/shop", "--head", "feat/cart"])
  expect(args).toContain("number,title,url,state,isDraft,headRepositoryOwner")
})

test("parsePrList: the first open PR from the same owner, with a url built here", () => {
  const list = [
    { number: 9, title: "From a fork", url: "https://evil.test", state: "OPEN", isDraft: false, headRepositoryOwner: { login: "someone" } },
    { number: 12, title: "  Fix cart  ", url: "javascript:alert(1)", state: "OPEN", isDraft: true, headRepositoryOwner: { login: "ACME" } },
  ]
  expect(parsePrList(JSON.stringify(list), SPEC)).toEqual({ number: 12, title: "Fix cart", url: "https://github.com/acme/shop/pull/12", isDraft: true })
  expect(parsePrList("[]", SPEC)).toBeNull()
  expect(parsePrList(JSON.stringify([{ number: 3, state: "MERGED", headRepositoryOwner: { login: "acme" } }]), SPEC)).toBeNull()
  expect(parsePrList(JSON.stringify([{ number: -1, headRepositoryOwner: { login: "acme" } }]), SPEC)).toBeNull()
  expect(parsePrList("not json", SPEC)).toBeUndefined()
  expect(parsePrList("{}", SPEC)).toBeUndefined()
})

test("ghOutcome: missing gh and signed out are unavailable; other errors failed", () => {
  expect(ghOutcome({ code: 1, stdout: "", stderr: "", missing: true }, SPEC)).toEqual({ kind: "unavailable" })
  expect(ghOutcome({ code: 4, stdout: "", stderr: "", missing: false }, SPEC)).toEqual({ kind: "unavailable" })
  expect(ghOutcome({ code: 1, stdout: "", stderr: "To get started with GitHub CLI, please run:  gh auth login", missing: false }, SPEC)).toEqual({ kind: "unavailable" })
  expect(ghOutcome({ code: 1, stdout: "", stderr: "HTTP 502", missing: false }, SPEC)).toEqual({ kind: "failed" })
  expect(ghOutcome(ok("oops"), SPEC)).toEqual({ kind: "failed" })
  expect(ghOutcome(ok("[]"), SPEC)).toEqual({ kind: "ok", pr: null })
})

test("isStale: unknown or older than the ttl", () => {
  expect(isStale(undefined, 1000, 100)).toBe(true)
  expect(isStale(950, 1000, 100)).toBe(false)
  expect(isStale(900, 1000, 100)).toBe(true)
})

test("prUrl and isPrUrl: only GitHub PR links with a valid repo", () => {
  expect(prUrl(SPEC, 7)).toBe("https://github.com/acme/shop/pull/7")
  expect(isPrUrl("https://github.com/acme/shop/pull/7")).toBe(true)
  expect(isPrUrl("http://github.com/acme/shop/pull/7")).toBe(false)
  expect(isPrUrl("https://github.com.evil.test/acme/shop/pull/7")).toBe(false)
  expect(isPrUrl("https://github.com/acme/../pull/7")).toBe(false)
  expect(isPrUrl("https://github.com/acme/shop/pull/7?x=1")).toBe(false)
  expect(isPrUrl("javascript:alert(1)")).toBe(false)
})
