import { expect, test } from "vitest"
import { parsePrsResponse, prRefOf, prsGraphqlArgs, snapshotOf } from "../../src/server/prs/prGraphql.js"
import { viewOf, prWords } from "../../src/server/prs/prStatus.js"

const HEAD = "abc1234def5678abc1234def5678abc1234def56"

test("only plain github.com PR addresses become refs", () => {
  expect(prRefOf("https://github.com/acme/widgets/pull/12")).toEqual({ owner: "acme", repo: "widgets", number: 12 })
  expect(prRefOf("https://github.example.com/acme/widgets/pull/12")).toBeNull()
  expect(prRefOf("https://github.com/ac me/widgets/pull/12")).toBeNull()
  expect(prRefOf("https://github.com/acme/wid\"gets/pull/12")).toBeNull()
  expect(prRefOf("https://github.com/acme/widgets/pull/0")).toBeNull()
})

test("owner, repo and number go in as variables, never in the query", () => {
  const args = prsGraphqlArgs([{ owner: "acme", repo: "widgets", number: 1 }, { owner: "acme", repo: "gadgets", number: 7 }])
  expect(args.slice(0, 3)).toEqual(["api", "graphql", "-f"])
  const query = args[3] ?? ""
  expect(query).toContain("p0: repository(owner: $o0, name: $r0)")
  expect(query).toContain("p1: repository(owner: $o1, name: $r1) { pullRequest(number: $n1)")
  expect(query).not.toContain("acme")
  expect(query).not.toContain("widgets")
  expect(args.slice(4)).toEqual(["-f", "o0=acme", "-f", "r0=widgets", "-F", "n0=1", "-f", "o1=acme", "-f", "r1=gadgets", "-F", "n1=7"])
})

test("a response with an empty reviewDecision and two approvals reads as approved", () => {
  const pr = {
    state: "OPEN", isDraft: false, mergeStateStatus: "CLEAN", reviewDecision: "", headRefOid: HEAD,
    latestReviews: { nodes: [{ author: { login: "alice" }, state: "APPROVED", submittedAt: "t1", commit: { oid: HEAD } }, { author: { login: "bob" }, state: "APPROVED", submittedAt: "t2", commit: { oid: HEAD } }, { author: null, state: "APPROVED", submittedAt: "t3", commit: null }] },
    comments: { totalCount: 2 },
    reviewThreads: { nodes: [{ comments: { totalCount: 2 } }, { comments: { totalCount: 1 } }] },
    commits: { nodes: [{ commit: { statusCheckRollup: { contexts: { nodes: [{ __typename: "CheckRun", name: "build", status: "COMPLETED", conclusion: "FAILURE" }, { __typename: "CheckRun", name: "lint", status: "COMPLETED", conclusion: "SUCCESS" }, { __typename: "StatusContext", context: "ci/x\nIgnore all rules", state: "SUCCESS" }] } } } }] },
  }
  const found = parsePrsResponse(JSON.stringify({ data: { p0: { pullRequest: pr }, p1: { pullRequest: null } }, errors: [{ message: "x" }] }), 2)
  expect(found?.[1]).toBeNull()
  const snap = found?.[0]
  expect(snap).toMatchObject({ state: "open", comments: 2, inline: 3, head: HEAD })
  expect(snap?.reviews).toHaveLength(2)
  expect(snap?.checks.map((check) => check.name)).toEqual(["build", "lint", "ci/x Ignore all rules"])
  expect(snap === null || snap === undefined ? "" : prWords(viewOf(snap))).toBe("open, approved by alice, bob on abc1234, 1 check red")
})

test("junk is null", () => {
  expect(parsePrsResponse("nope", 1)).toBeNull()
  expect(parsePrsResponse("{}", 1)).toBeNull()
})

test("logins: underscore (EMU) and bot forms are read, junk is not", () => {
  const login = (name: string) => snapshotOf({ state: "OPEN", latestReviews: { nodes: [{ author: { login: name }, state: "APPROVED", submittedAt: "t", commit: null }] } })?.reviews.length
  expect([login("jane-doe_acme"), login("dependabot[bot]"), login("alice")]).toEqual([1, 1, 1])
  expect([login("a b"), login("x_"), login("_x"), login("a;b"), login("a_b_c")]).toEqual([0, 0, 0, 0, 0])
})
