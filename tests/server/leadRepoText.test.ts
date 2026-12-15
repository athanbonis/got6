import { expect, test } from "vitest"
import { repoStatusText } from "../../src/server/lead/leadRepoText.js"

test("no repos shows nothing", () => {
  expect(repoStatusText([], false)).toBe("")
})

test("a lone trusted repo shows name and path only", () => {
  expect(repoStatusText([{ name: "org/repo", path: "/g/org/repo", sharedWith: [] }], true)).toBe(" · repo: org/repo at /g/org/repo")
})

test("sharing spaces are named and untrusted is flagged", () => {
  expect(repoStatusText([{ name: "org/repo", path: "/g/org/repo", sharedWith: ["Space2", "Space3"] }], false)).toBe(" · repo: org/repo at /g/org/repo (shared with Space2, Space3) · untrusted")
})

test("many repos are capped", () => {
  const repos = [1, 2, 3, 4, 5].map((n) => ({ name: `o/r${n}`, path: `/p${n}`, sharedWith: [] }))
  expect(repoStatusText(repos, true)).toBe(" · repo: o/r1 at /p1; o/r2 at /p2; o/r3 at /p3; +2 more")
})
