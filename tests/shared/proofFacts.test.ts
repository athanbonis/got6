import { expect, test } from "vitest"
import type { ActivityEntry } from "../../src/shared/activity.js"
import { ciCounts, isProofSources, parseProofFacts, proofArgs, raisedCardIn, shotPair } from "../../src/shared/proofFacts.js"

const run = (conclusion: string, status = "COMPLETED") => ({ __typename: "CheckRun", name: "x", status, conclusion })

test("counts checks: passed, skipped, failed, running", () => {
  const rollup = [run("SUCCESS"), run("SUCCESS"), run("SKIPPED"), run("NEUTRAL"), run("FAILURE"), run("", "IN_PROGRESS"), { __typename: "StatusContext", context: "c", state: "SUCCESS" }, { __typename: "StatusContext", context: "d", state: "PENDING" }]
  expect(ciCounts(rollup)).toEqual({ passed: 3, failed: 1, skipped: 2, running: 2 })
})

test("no checks is no CI", () => {
  expect(ciCounts([])).toBeNull()
  expect(ciCounts(undefined)).toBeNull()
  expect(ciCounts([{ nonsense: true }])).toBeNull()
})

test("reads size and checks; leaves out what gh did not give", () => {
  expect(parseProofFacts(JSON.stringify({ changedFiles: 6, additions: 49, deletions: 43, statusCheckRollup: [run("SUCCESS")] }))).toEqual({ files: { count: 6, additions: 49, deletions: 43 }, ci: { passed: 1, failed: 0, skipped: 0, running: 0 } })
  expect(parseProofFacts(JSON.stringify({ changedFiles: 6, additions: 49 }))).toEqual({})
  expect(parseProofFacts(JSON.stringify({ changedFiles: 2, additions: 1, deletions: 0, statusCheckRollup: [] }))).toEqual({ files: { count: 2, additions: 1, deletions: 0 } })
  expect(parseProofFacts("not json")).toEqual({})
  expect(parseProofFacts("[]")).toEqual({})
})

test("asks gh for just those fields", () => {
  expect(proofArgs("o/r", 12)).toEqual(["pr", "view", "12", "--repo", "o/r", "--json", "changedFiles,additions,deletions,statusCheckRollup"])
})

const result = (output: string, error = false): ActivityEntry => ({ at: "2026-01-01T00:00:00Z", step: { kind: "result", toolUseId: "t", output, error, helper: null } })

test("a card is the lead's only when its log says decide added it", () => {
  expect(raisedCardIn([result("Card abc added. The owner answers")], "abc")).toBe(true)
  expect(raisedCardIn([result("Card abc was already open; it is moved up.")], "abc")).toBe(true)
  expect(raisedCardIn([result("Card abc withdrawn.")], "abc")).toBe(false)
  expect(raisedCardIn([result("Card abcd added.")], "abc")).toBe(false)
  expect(raisedCardIn([result("Card abc added.", true)], "abc")).toBe(false)
  expect(raisedCardIn([], "abc")).toBe(false)
})

test("a shot pair needs both before and after, by name", () => {
  expect(shotPair(["after.png", "before.PNG", "notes.md"])).toEqual({ before: "before.PNG", after: "after.png" })
  expect(shotPair(["before.png"])).toBeNull()
  expect(shotPair(["after.jpg", "before-1.png", "xbefore.png"])).toBeNull()
  expect(shotPair(["before.gif", "after.gif"])).toBeNull()
})

test("checks the proof route's answer", () => {
  expect(isProofSources({})).toBe(true)
  expect(isProofSources({ files: { count: 1, additions: 2, deletions: 3 }, ci: { passed: 1, failed: 0, skipped: 0, running: 0 }, shots: { before: "/a", after: "/b" }, replyId: "m1" })).toBe(true)
  expect(isProofSources({ files: { count: "1" } })).toBe(false)
  expect(isProofSources({ shots: { before: "/a" } })).toBe(false)
  expect(isProofSources(null)).toBe(false)
})
