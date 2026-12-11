import { expect, test } from "vitest"
import { makesWorktreeFirst } from "../../src/server/worktrees/worktreeStart.js"

test("Got6 makes the worktree first only with a setup, a branch and a folder rule", () => {
  expect(makesWorktreeFirst({ hasSetup: true, branch: "worktree-a", hasFolderRule: true })).toBe(true)
  expect(makesWorktreeFirst({ hasSetup: false, branch: "worktree-a", hasFolderRule: true })).toBe(false)
  expect(makesWorktreeFirst({ hasSetup: true, branch: undefined, hasFolderRule: true })).toBe(false)
  expect(makesWorktreeFirst({ hasSetup: true, branch: "worktree-a", hasFolderRule: false })).toBe(false)
})
