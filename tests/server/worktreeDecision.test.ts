import { expect, test } from "vitest"
import { judgeWorktree, planCleanup, type WorktreeCheck } from "../../src/server/worktrees/worktreeDecision.js"

const CLEAN: WorktreeCheck = { changes: 0, unpushed: 0, inUse: false }
const REMOVE = { remove: true, anyway: false }
const ANYWAY = { remove: true, anyway: true }

test("a clean worktree is removed without force", () => {
  expect(judgeWorktree(CLEAN)).toEqual({ clean: true })
  expect(planCleanup(CLEAN, REMOVE)).toEqual({ action: "remove", force: false })
})

test("uncommitted changes or unpushed commits keep it, saying why", () => {
  expect(planCleanup({ ...CLEAN, changes: 3 }, REMOVE)).toEqual({ action: "keep", reason: "has uncommitted changes" })
  expect(planCleanup({ ...CLEAN, unpushed: 2 }, REMOVE)).toEqual({ action: "keep", reason: "has 2 commits not pushed" })
  expect(planCleanup({ ...CLEAN, unpushed: 1 }, REMOVE)).toEqual({ action: "keep", reason: "has 1 commit not pushed" })
  expect(planCleanup({ changes: 1, unpushed: 2, inUse: false }, REMOVE)).toEqual({ action: "keep", reason: "has uncommitted changes and 2 commits not pushed" })
})

test("remove anyway forces only over uncommitted changes", () => {
  expect(planCleanup({ ...CLEAN, changes: 1 }, ANYWAY)).toEqual({ action: "remove", force: true })
  expect(planCleanup({ ...CLEAN, unpushed: 4 }, ANYWAY)).toEqual({ action: "remove", force: false })
})

test("in use or unknown is kept even with remove anyway", () => {
  expect(planCleanup({ ...CLEAN, inUse: true }, ANYWAY)).toEqual({ action: "keep", reason: "is still in use" })
  expect(planCleanup({ ...CLEAN, changes: null }, ANYWAY)).toEqual({ action: "keep", reason: "could not be checked" })
  expect(planCleanup({ ...CLEAN, unpushed: null }, ANYWAY)).toEqual({ action: "keep", reason: "could not be checked" })
  expect(judgeWorktree({ ...CLEAN, inUse: true })).toEqual({ clean: false, reason: "is still in use", overridable: false })
})

test("safe clones inside it do not count, but removal then needs force", () => {
  expect(planCleanup({ ...CLEAN, safeClones: 1 }, REMOVE)).toEqual({ action: "remove", force: true })
  expect(planCleanup({ ...CLEAN, unpushed: 2, safeClones: 1 }, ANYWAY)).toEqual({ action: "remove", force: true })
  expect(planCleanup({ ...CLEAN, unpushed: 2, safeClones: 1 }, REMOVE)).toEqual({ action: "keep", reason: "has 2 commits not pushed" })
})

test("a clone with something to lose is named", () => {
  const clone = "uncommitted changes in TeamMetrics (a separate clone)"
  expect(planCleanup({ ...CLEAN, changes: 1, clones: [clone] }, REMOVE)).toEqual({ action: "keep", reason: `has ${clone}` })
  expect(planCleanup({ ...CLEAN, changes: 3, clones: [clone] }, REMOVE)).toEqual({ action: "keep", reason: `has uncommitted changes, ${clone}` })
  expect(planCleanup({ ...CLEAN, changes: 1, unpushed: 1, clones: [clone] }, REMOVE)).toEqual({ action: "keep", reason: `has ${clone} and 1 commit not pushed` })
  expect(planCleanup({ ...CLEAN, changes: 1, clones: [clone] }, ANYWAY)).toEqual({ action: "remove", force: true })
})

test("not chosen keeps it, however clean", () => {
  expect(planCleanup(CLEAN, { remove: false, anyway: true })).toEqual({ action: "keep", reason: null })
})
