import { expect, test } from "vitest"
import { keptRefFor, parseKeptRef } from "../../src/server/worktrees/keptRef.js"

test("the kept ref is named after the agent, safe for git", () => {
  expect(keptRefFor("fixer")).toBe("refs/got6/kept/fixer")
  expect(keptRefFor("Fix the cart!")).toMatch(/^refs\/got6\/kept\/[A-Za-z0-9._-]+$/)
  expect(keptRefFor("..bad.lock")).not.toMatch(/\.lock$|\.\./)
  expect(keptRefFor("")).toBe("refs/got6/kept/agent")
})

test("from_kept takes a name or the full ref, nothing else", () => {
  expect(parseKeptRef("fixer")).toBe("refs/got6/kept/fixer")
  expect(parseKeptRef("refs/got6/kept/fixer")).toBe("refs/got6/kept/fixer")
  expect(parseKeptRef("refs/heads/main")).toBeNull()
  expect(parseKeptRef("a b")).toBeNull()
  expect(parseKeptRef("../x")).toBeNull()
  expect(parseKeptRef("")).toBeNull()
})
