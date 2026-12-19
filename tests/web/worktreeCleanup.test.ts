import { expect, test } from "vitest"
import type { WorktreeInfo } from "../../src/shared/types.js"
import { defaultChecked, isWorktreeInfo, worktreeOption, worktreeRequest } from "../../web/src/worktreeCleanup.js"

const CLEAN: WorktreeInfo = { paneId: "p1", agentName: "fixer", branch: "worktree-fixer", path: "C:/r/wt", removable: true, reason: null, canForce: false }
const DIRTY: WorktreeInfo = { ...CLEAN, paneId: "p2", agentName: "tester", branch: "worktree-tester", removable: false, reason: "has 2 commits not pushed", canForce: true }
const IN_USE: WorktreeInfo = { ...CLEAN, paneId: "p3", removable: false, reason: "is still in use", canForce: false }
const GONE: WorktreeInfo = { ...CLEAN, paneId: "p4", path: null, removable: false }

test("clean is offered ticked; not clean says why, with remove anyway unticked", () => {
  expect(worktreeOption(CLEAN, false)).toEqual({ paneId: "p1", label: "Remove its worktree and branch worktree-fixer", note: null, checkedByDefault: true })
  expect(worktreeOption(DIRTY, false)).toEqual({ paneId: "p2", label: "Remove anyway", note: "Its worktree stays: it has 2 commits not pushed.", checkedByDefault: false })
  expect(worktreeOption(DIRTY, true)?.note).toBe("tester's worktree stays: it has 2 commits not pushed.")
  expect(worktreeOption(IN_USE, false)).toMatchObject({ label: null, note: "Its worktree stays: it is still in use." })
  expect(worktreeOption(GONE, false)).toBeNull()
  expect(defaultChecked([CLEAN, DIRTY, IN_USE])).toEqual(new Set(["p1"]))
})

test("the request sends remove anyway only for a ticked worktree that is not clean", () => {
  expect(worktreeRequest([CLEAN, DIRTY], new Set(["p1"]))).toEqual({ remove: ["p1"], anyway: [] })
  expect(worktreeRequest([CLEAN, DIRTY], new Set(["p2"]))).toEqual({ remove: ["p2"], anyway: ["p2"] })
  expect(worktreeRequest([CLEAN, DIRTY, IN_USE, GONE], new Set(["p3", "p4", "other"]))).toEqual({ remove: [], anyway: [] })
})

test("the guard rejects a malformed answer", () => {
  expect(isWorktreeInfo(CLEAN)).toBe(true)
  expect(isWorktreeInfo({ ...CLEAN, removable: "yes" })).toBe(false)
  expect(isWorktreeInfo(null)).toBe(false)
})

test("a retired worktree is only told about: no box, never in the request, never ticked", () => {
  const retired: WorktreeInfo = { ...CLEAN, paneId: "p5", retire: true }
  expect(worktreeOption(retired, false)).toEqual({ paneId: "p5", label: null, note: "Its worktree is saved to a kept ref and removed. Branch worktree-fixer stays.", checkedByDefault: false })
  expect(worktreeOption({ ...retired, path: null }, false)).toBeNull()
  expect(defaultChecked([retired])).toEqual(new Set())
  expect(worktreeRequest([retired], new Set(["p5"]))).toEqual({ remove: [], anyway: [] })
  expect(isWorktreeInfo(retired)).toBe(true)
  expect(isWorktreeInfo({ ...retired, retire: "yes" })).toBe(false)
})
