import { expect, test } from "vitest"
import { announcers, repoOfKey } from "../../src/server/prs/prRound.js"

const K = "pr:github.com/acme/widgets#7"
const space = (id: string, source: string | null, keys: string[], owned: string[] = []) => ({ id, source, keys, owned })

test("the repo comes from the PR key, lowercase", () => {
  expect(repoOfKey("pr:github.com/Acme/Widgets#7")).toBe("acme/widgets")
  expect(repoOfKey("nonsense")).toBeNull()
})

test("tier 1: the space that owns the PR announces it, even against the main-repo space", () => {
  const result = announcers([space("a", "acme/widgets", [K]), space("b", "acme/other", [K], [K])])
  expect(result.get(K)).toBe("b")
})

test("tier 1: two owners, the main-repo one wins, else the first", () => {
  expect(announcers([space("a", null, [K], [K]), space("b", "Acme/Widgets", [K], [K])]).get(K)).toBe("b")
  expect(announcers([space("a", "acme/x", [K], [K]), space("b", "acme/y", [K], [K])]).get(K)).toBe("a")
})

test("tier 2: nobody owns it, the main-repo space wins", () => {
  expect(announcers([space("a", "acme/x", [K]), space("b", "acme/widgets", [K])]).get(K)).toBe("b")
})

test("tier 3: otherwise the first space in order", () => {
  expect(announcers([space("a", null, [K]), space("b", "acme/y", [K])]).get(K)).toBe("a")
})

test("each PR is decided on its own, and a PR in one space goes to that space", () => {
  const other = "pr:github.com/acme/gadgets#1"
  const result = announcers([space("a", null, [K, other], [other]), space("b", null, [K])])
  expect(result.get(K)).toBe("a")
  expect(result.get(other)).toBe("a")
  expect(announcers([space("b", null, [other])]).get(other)).toBe("b")
})
