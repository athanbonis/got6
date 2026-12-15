import { expect, test } from "vitest"
import { EMPTY_PROGRESS, SETUP_STEPS, FLOW_VERSION, nextStep, newSteps, parseProgress, shouldShowSetup, skippedAll, withOutcome, finished, skippedNew } from "../../src/shared/firstRun.js"

test("progress from disk keeps only known steps and outcomes", () => {
  expect(parseProgress(null)).toEqual(EMPTY_PROGRESS)
  expect(parseProgress("nope")).toEqual(EMPTY_PROGRESS)
  expect(parseProgress({ steps: { checks: "done", hooks: "skipped", bogus: "done", engine: "maybe" }, finished: true })).toEqual({
    steps: { checks: "done", hooks: "skipped" },
    finished: true,
  })
  expect(parseProgress({ steps: [], finished: "yes" })).toEqual(EMPTY_PROGRESS)
})

test("outcomes add up and the next step is the first one not yet done or skipped", () => {
  expect(nextStep(EMPTY_PROGRESS)).toBe("checks")
  const one = withOutcome(EMPTY_PROGRESS, "checks", "done")
  expect(nextStep(one)).toBe("projects")
  const two = withOutcome(withOutcome(one, "projects", "done"), "you", "skipped")
  expect(nextStep(two)).toBe("look")
  expect(nextStep(two, ["checks", "you", "look"])).toBe("look")
  const all = SETUP_STEPS.reduce((progress, step) => withOutcome(progress, step, "done"), two)
  expect(nextStep(all)).toBe("done")
  expect(EMPTY_PROGRESS.steps).toEqual({})
})

test("steps saved by an older setup (engine, import) are dropped", () => {
  expect(parseProgress({ steps: { engine: "done", import: "skipped", you: "done" } }).steps).toEqual({ you: "done" })
})

test("finishing marks the whole setup as finished", () => {
  expect(finished(EMPTY_PROGRESS)).toEqual({ steps: {}, finished: true, version: FLOW_VERSION })
})

test("setup shows by itself only on a first run: no spaces and not finished", () => {
  expect(shouldShowSetup({ progress: EMPTY_PROGRESS, spaceCount: 0 })).toBe(true)
  expect(shouldShowSetup({ progress: EMPTY_PROGRESS, spaceCount: 2 })).toBe(false)
  const started = withOutcome(EMPTY_PROGRESS, "checks", "done")
  expect(shouldShowSetup({ progress: started, spaceCount: 0 })).toBe(true)
  expect(shouldShowSetup({ progress: started, spaceCount: 1 })).toBe(false)
  expect(shouldShowSetup({ progress: finished(started), spaceCount: 0 })).toBe(false)
})

test("steps from the older order still count", () => {
  expect(parseProgress({ steps: { checks: "done", hooks: "skipped", you: "done" } }).steps).toEqual({ checks: "done", hooks: "skipped", you: "done" })
})

test("skipping all marks every open step skipped, keeps done ones, and finishes", () => {
  const started = withOutcome(EMPTY_PROGRESS, "checks", "done")
  const skipped = skippedAll(started, ["checks", "you", "look"])
  expect(skipped.steps).toEqual({ checks: "done", you: "skipped", look: "skipped" })
  expect(skipped).toMatchObject({ finished: true, skippedAll: true, version: FLOW_VERSION })
  expect(finished(skipped).skippedAll).toBeUndefined()
})

test("a skipped desk that finishes only new steps stays skipped", () => {
  const skipped = { steps: { checks: "skipped", you: "skipped" }, finished: true, version: 2, skippedAll: true } as const
  const after = finished(withOutcome(skipped, "projects", "done"))
  expect(after).toEqual({ steps: { ...skipped.steps, projects: "done" }, finished: true, version: FLOW_VERSION, skippedAll: true })
  expect(finished(withOutcome(skipped, "checks", "done")).skippedAll).toBeUndefined()
})

test("version and skip-all survive the disk round trip; junk is dropped", () => {
  const saved = skippedAll(EMPTY_PROGRESS, ["checks"])
  expect(parseProgress(JSON.parse(JSON.stringify(saved)))).toEqual(saved)
  expect(parseProgress({ steps: {}, finished: true, version: "2", skippedAll: "yes" })).toEqual({ steps: {}, finished: true })
  expect(parseProgress({ steps: {}, finished: true, version: -1.5 })).toEqual({ steps: {}, finished: true })
})

test("after an update only the steps new since the last finish show", () => {
  // Finished before versions were tracked: they saw the first flow.
  const old = { steps: { checks: "done" as const }, finished: true }
  expect(newSteps(old)).toEqual(["projects", "look", "extras"])
  expect(newSteps({ ...old, version: FLOW_VERSION })).toEqual([])
  expect(newSteps({ ...old, version: 1 })).toEqual(["projects", "look", "extras"])
  expect(newSteps({ ...old, version: 2 })).toEqual(["projects"])
  expect(newSteps(EMPTY_PROGRESS)).toEqual([])
  expect(newSteps({ steps: {}, finished: false, version: 1 })).toEqual([])
})

test("setup opens by itself for new steps on a finished desk, but not otherwise", () => {
  const old = { steps: {}, finished: true }
  expect(shouldShowSetup({ progress: old, spaceCount: 3 })).toBe(true)
  expect(shouldShowSetup({ progress: finished(old), spaceCount: 3 })).toBe(false)
})

test("closing an auto-opened dialog skips the new steps it showed, so it does not reopen", () => {
  const before = { steps: { checks: "done", you: "done", look: "done", extras: "done" }, finished: true, version: 2 } as const
  expect(shouldShowSetup({ progress: before, spaceCount: 3 })).toBe(true)
  const after = skippedNew(before, newSteps(before))
  expect(after).toEqual({ steps: { ...before.steps, projects: "skipped" }, finished: true, version: FLOW_VERSION })
  expect(shouldShowSetup({ progress: after, spaceCount: 3 })).toBe(false)
})

test("skipping new steps keeps steps already decided and an earlier Skip setup", () => {
  const before = { steps: { projects: "done" }, finished: true, version: 2, skippedAll: true } as const
  expect(skippedNew(before, ["projects"])).toEqual({ steps: { projects: "done" }, finished: true, version: FLOW_VERSION, skippedAll: true })
})
