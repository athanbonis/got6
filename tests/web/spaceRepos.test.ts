import { expect, test } from "vitest"
import { ATTACH_ERRORS } from "../../src/shared/spaceRepos.js"
import { attachErrorFrom, repoActionText } from "../../web/src/spaceRepos.js"

test("documented attach errors map to themselves, with the path to confirm or the agents in the way", () => {
  for (const code of ATTACH_ERRORS) expect(attachErrorFrom(400, { error: code }).error).toBe(code)
  expect(attachErrorFrom(409, { error: "confirm_outside", path: "D:/code/web" })).toEqual({ error: "confirm_outside", path: "D:/code/web" })
  expect(attachErrorFrom(409, { error: "in_use", agents: ["fixer", 3] })).toEqual({ error: "in_use", agents: ["fixer"] })
})

test("anything else is busy on 409, failed otherwise", () => {
  expect(attachErrorFrom(409, null)).toEqual({ error: "busy" })
  expect(attachErrorFrom(500, { error: "internal" })).toEqual({ error: "failed" })
})

test("every error has short text; in_use names the agents", () => {
  for (const code of ATTACH_ERRORS) expect(repoActionText(code).length).toBeGreaterThan(0)
  expect(repoActionText("in_use", ["fixer"])).toBe("fixer still has a worktree there and keeps it until it ends.")
  expect(repoActionText("in_use", ["a", "b"])).toBe("a, b still have worktrees there and keep them until they end.")
})
