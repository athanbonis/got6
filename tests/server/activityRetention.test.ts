import { expect, test } from "vitest"
import type { ActivityPlace, ActivitySummary } from "../../src/server/messages/activityLog.js"
import { ACTIVITY_KEEP_MS, createActivityCleanup, shouldRemove, type MergeCheck } from "../../src/server/messages/activityRetention.js"
import { checkoutPlace, ghMergeCheck } from "../../src/server/prs/agentPrs.js"
import type { GhResult } from "../../src/server/core/gh.js"

const DAY = 24 * 60 * 60_000
const NOW = Date.UTC(2026, 10, 27)
const PLACE: ActivityPlace = { org: "acme", repo: "garden", branch: "feat/beds" }
const summary = (paneId: string, ageDays: number, places: ActivityPlace[] = [PLACE]): ActivitySummary => ({ paneId, lastAt: NOW - ageDays * DAY, places })

function fakeLog(summaries: ActivitySummary[]) {
  const removed: string[] = []
  return {
    removed,
    log: {
      summaries: async () => summaries.filter((entry) => !removed.includes(entry.paneId)),
      remove: async (paneId: string) => {
        removed.push(paneId)
      },
      idle: async () => undefined,
    },
  }
}

const mergedBy = (table: Record<string, boolean | null>): MergeCheck => async (place) => table[place.branch] ?? null

test("the rule: removed only when old enough and every branch is known merged", () => {
  const old = summary("a", 31)
  expect(shouldRemove(old, [true], NOW, ACTIVITY_KEEP_MS, false)).toBe(true)
  expect(shouldRemove(summary("a", 29), [true], NOW, ACTIVITY_KEEP_MS, false)).toBe(false)
  expect(shouldRemove(old, [false], NOW, ACTIVITY_KEEP_MS, false)).toBe(false)
  expect(shouldRemove(old, [null], NOW, ACTIVITY_KEEP_MS, false)).toBe(false)
  expect(shouldRemove(summary("a", 31, []), [], NOW, ACTIVITY_KEEP_MS, false)).toBe(false)
  expect(shouldRemove(summary("a", 31, [PLACE, { ...PLACE, branch: "b" }]), [true, null], NOW, ACTIVITY_KEEP_MS, false)).toBe(false)
  // Ending the agent does not cut the 30 days short: whichever is later.
  expect(shouldRemove(summary("a", 1), [true], NOW, ACTIVITY_KEEP_MS, true)).toBe(false)
  expect(shouldRemove(summary("a", 1), [null], NOW, ACTIVITY_KEEP_MS, true)).toBe(false)
})

test("a sweep with a fake clock removes only old, merged logs and asks gh only about old ones", async () => {
  const { log, removed } = fakeLog([
    summary("old-merged", 40),
    summary("old-open", 40, [{ ...PLACE, branch: "open" }]),
    summary("old-unknown", 40, [{ ...PLACE, branch: "unknown" }]),
    summary("young-merged", 3),
    summary("no-place", 40, []),
  ])
  const asked: string[] = []
  const merged: MergeCheck = async (place) => {
    asked.push(place.branch)
    return mergedBy({ "feat/beds": true, open: false })(place)
  }
  const cleanup = createActivityCleanup({ log, merged, now: () => NOW })
  expect(await cleanup.sweep()).toBe(1)
  expect(removed).toEqual(["old-merged"])
  expect(asked.sort()).toEqual(["feat/beds", "open", "unknown"])
})

test("ending an agent removes its log only when it is old enough and its branch is merged", async () => {
  const { log, removed } = fakeLog([summary("merged", 40), summary("young", 1), summary("open", 40, [{ ...PLACE, branch: "open" }])])
  const cleanup = createActivityCleanup({ log, merged: mergedBy({ "feat/beds": true, open: false }), now: () => NOW })
  expect(await cleanup.ended("merged")).toBe(true)
  expect(await cleanup.ended("young")).toBe(false)
  expect(await cleanup.ended("open")).toBe(false)
  expect(await cleanup.ended("missing")).toBe(false)
  expect(removed).toEqual(["merged"])
})

test("a failing log or check never throws and keeps everything", async () => {
  const cleanup = createActivityCleanup({ log: { summaries: async () => Promise.reject(new Error("disk")), remove: async () => undefined, idle: async () => undefined }, merged: async () => true, now: () => NOW })
  expect(await cleanup.sweep()).toBe(0)
  expect(await cleanup.ended("x")).toBe(false)
  const { log, removed } = fakeLog([summary("a", 40)])
  const throwing = createActivityCleanup({ log, merged: async () => Promise.reject(new Error("gh")), now: () => NOW })
  expect(await throwing.sweep()).toBe(0)
  expect(removed).toEqual([])
})

test("the gh check: a merged PR from the same owner counts; none, a fork's, or a failure do not", async () => {
  const calls: string[][] = []
  const gh = (result: Partial<GhResult>) => async (args: string[]): Promise<GhResult> => {
    calls.push(args)
    return { code: 0, stdout: "[]", stderr: "", missing: false, ...result }
  }
  expect(await ghMergeCheck(gh({ stdout: JSON.stringify([{ number: 4, headRepositoryOwner: { login: "Acme" } }]) }))(PLACE)).toBe(true)
  expect(calls[0]).toEqual(["pr", "list", "--repo", "acme/garden", "--head", "feat/beds", "--state", "merged", "--json", "number,headRepositoryOwner", "--limit", "10"])
  expect(await ghMergeCheck(gh({ stdout: "[]" }))(PLACE)).toBe(false)
  expect(await ghMergeCheck(gh({ stdout: JSON.stringify([{ number: 4, headRepositoryOwner: { login: "fork" } }]) }))(PLACE)).toBe(false)
  expect(await ghMergeCheck(gh({ code: 1 }))(PLACE)).toBeNull()
  expect(await ghMergeCheck(gh({ missing: true }))(PLACE)).toBeNull()
  expect(await ghMergeCheck(gh({ stdout: "not json" }))(PLACE)).toBeNull()
  expect(await ghMergeCheck(gh({}))({ ...PLACE, branch: "-x" })).toBeNull()
})

test("a checkout's place comes from its branch and origin; anything missing gives none", async () => {
  const origin = async () => "git@github.com:acme/garden.git"
  expect(await checkoutPlace("C:/w", origin, async () => ({ branch: "feat/beds" }))).toEqual(PLACE)
  expect(await checkoutPlace("C:/w", origin, async () => ({ branch: null }))).toBeNull()
  expect(await checkoutPlace("C:/w", async () => null, async () => ({ branch: "feat/beds" }))).toBeNull()
  expect(await checkoutPlace("C:/w", async () => "https://example.com/x.git", async () => ({ branch: "feat/beds" }))).toBeNull()
})
