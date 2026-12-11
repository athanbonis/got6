import { expect, test } from "vitest"
import { diffPr, eventsNote, type PrSnapshot } from "../../src/server/prs/prEvents.js"

const HEAD = "abc1234def5678abc1234def5678abc1234def56"
const snap = (extra: Partial<PrSnapshot> = {}): PrSnapshot => ({ state: "open", draft: false, merge: "CLEAN", review: "", head: HEAD, reviews: [], comments: 0, inline: 0, checks: [], ...extra })
const review = (author: string, state: string, at = "t1") => ({ author, state, commit: HEAD, at })

test("first sight and no change make no events", () => {
  expect(diffPr(undefined, snap({ reviews: [review("alice", "APPROVED")], comments: 3 }))).toEqual([])
  const same = snap({ reviews: [review("alice", "APPROVED")], comments: 3, checks: [{ name: "build", result: "fail" }] })
  expect(diffPr(same, same)).toEqual([])
})

test("a new approval and a new change request", () => {
  expect(diffPr(snap(), snap({ reviews: [review("alice", "APPROVED")] }))).toEqual([{ kind: "review", who: "alice", state: "APPROVED", commit: HEAD }])
  const before = snap({ reviews: [review("carol", "APPROVED")] })
  expect(diffPr(before, snap({ reviews: [review("carol", "CHANGES_REQUESTED", "t2")] }))).toEqual([{ kind: "review", who: "carol", state: "CHANGES_REQUESTED", commit: HEAD }])
})

test("new issue and inline comments are counted, fewer are not an event", () => {
  expect(diffPr(snap({ comments: 1, inline: 1 }), snap({ comments: 3, inline: 1 }))).toEqual([{ kind: "comments", issue: 2, inline: 0 }])
  expect(diffPr(snap({ comments: 1, inline: 1 }), snap({ comments: 1, inline: 4 }))).toEqual([{ kind: "comments", issue: 0, inline: 3 }])
  expect(diffPr(snap({ comments: 2 }), snap({ comments: 1 }))).toEqual([])
})

test("merged, closed and reopened", () => {
  expect(diffPr(snap(), snap({ state: "merged" }))).toEqual([{ kind: "merged" }])
  expect(diffPr(snap(), snap({ state: "closed" }))).toEqual([{ kind: "closed" }])
  expect(diffPr(snap({ state: "closed" }), snap())).toEqual([{ kind: "reopened" }])
})

test("a check going red, and all green after a fail", () => {
  expect(diffPr(snap({ checks: [{ name: "build", result: "pass" }] }), snap({ checks: [{ name: "build", result: "fail" }] }))).toEqual([{ kind: "red", name: "build" }])
  expect(diffPr(snap({ checks: [{ name: "build", result: "fail" }] }), snap({ checks: [{ name: "build", result: "pass" }] }))).toEqual([{ kind: "green" }])
  expect(diffPr(snap({ checks: [{ name: "build", result: "fail" }] }), snap({ checks: [{ name: "build", result: "running" }] }))).toEqual([])
})

test("the note is one short text for all PRs, empty when nothing happened", () => {
  expect(eventsNote("garden", [{ label: "PR #1", events: [] }])).toBe("")
  expect(eventsNote("garden", [{ label: "PR #1", events: [{ kind: "merged" }] }, { label: "PR #2", events: [{ kind: "comments", issue: 1, inline: 2 }, { kind: "green" }] }])).toBe("GitHub, garden:\nPR #1: merged\nPR #2: new 1 comment, 2 inline; checks green again")
})

test("a merged or closed PR tells only the merge or close, once", () => {
  const busy = { reviews: [review("jane-doe_acme", "APPROVED")], comments: 4, inline: 2, checks: [{ name: "build", result: "fail" as const }] }
  expect(diffPr(snap(), snap({ state: "merged", ...busy }))).toEqual([{ kind: "merged" }])
  expect(diffPr(snap(), snap({ state: "closed", ...busy }))).toEqual([{ kind: "closed" }])
  // Already merged or closed before: nothing, whatever else changed.
  expect(diffPr(snap({ state: "merged" }), snap({ state: "merged", ...busy }))).toEqual([])
  expect(diffPr(snap({ state: "closed" }), snap({ state: "closed", ...busy }))).toEqual([])
  expect(diffPr(snap({ state: "closed" }), snap({ state: "merged", ...busy }))).toEqual([{ kind: "merged" }])
  // Reopened: just that.
  expect(diffPr(snap({ state: "closed" }), snap({ ...busy }))).toEqual([{ kind: "reopened" }])
})
