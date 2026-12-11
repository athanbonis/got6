import { expect, test } from "vitest"
import { createSubagentTracker, SHELL_HELPER_TYPE } from "../../src/server/engine/subagents.js"

const MIN_MS = 60 * 1000

test("lists running subagent types oldest first", () => {
  const tracker = createSubagentTracker()
  tracker.started("w1:p1", "s-1", "a1", "general-purpose", 0)
  tracker.started("w1:p1", "s-1", "a2", "Explore", 1)
  tracker.started("w1:p2", "s-2", "a3", "Plan", 2)
  expect(tracker.running("w1:p1", "s-1", 3)).toEqual(["general-purpose", "Explore"])
  expect(tracker.running("w1:p2", "s-2", 3)).toEqual(["Plan"])
  expect(tracker.running("w9:p9", null, 3)).toEqual([])
})

test("a background shell job counts as a shell, not as a helper", () => {
  const tracker = createSubagentTracker()
  tracker.started("w1:p1", "s-1", "a1", "Explore", 0)
  tracker.started("w1:p1", "s-1", "sh1", "background job", 1, { type: SHELL_HELPER_TYPE })
  expect(tracker.running("w1:p1", "s-1", 2)).toEqual(["Explore"])
  expect(tracker.details("w1:p1", "s-1", 2).map((one) => one.id)).toEqual(["a1"])
  expect(tracker.shells("w1:p1", "s-1", 2)).toBe(1)
  tracker.stopped("w1:p1", "sh1")
  expect(tracker.shells("w1:p1", "s-1", 3)).toBe(0)
  expect(tracker.shells("w1:p1", "s-other", 3)).toBe(0)
})

test("a stop removes only that subagent", () => {
  const tracker = createSubagentTracker()
  tracker.started("w1:p1", "s-1", "a1", "general-purpose", 0)
  tracker.started("w1:p1", "s-1", "a2", "Explore", 1)
  tracker.stopped("w1:p1", "a1")
  expect(tracker.running("w1:p1", "s-1", 2)).toEqual(["Explore"])
})

test("a resume with the same id does not add a second entry", () => {
  const tracker = createSubagentTracker()
  tracker.started("w1:p1", "s-1", "a1", "Explore", 0)
  tracker.started("w1:p1", "s-1", "a2", "Plan", 1)
  tracker.started("w1:p1", "s-1", "a1", "Explore", 2)
  expect(tracker.running("w1:p1", "s-1", 3)).toEqual(["Explore", "Plan"])
  tracker.stopped("w1:p1", "a1")
  expect(tracker.running("w1:p1", "s-1", 3)).toEqual(["Plan"])
})

test("an empty agent type is ignored", () => {
  const tracker = createSubagentTracker()
  tracker.started("w1:p1", "s-1", "a1", "", 0)
  expect(tracker.running("w1:p1", "s-1", 1)).toEqual([])
})

test("a stop for an unknown id or pane is ignored", () => {
  const tracker = createSubagentTracker()
  tracker.started("w1:p1", "s-1", "a1", "Explore", 0)
  tracker.stopped("w1:p1", "nope")
  tracker.stopped("w9:p9", "a1")
  expect(tracker.running("w1:p1", "s-1", 1)).toEqual(["Explore"])
})

test("a helper with no sign of life for 15 minutes is dropped", () => {
  const tracker = createSubagentTracker()
  tracker.started("w1:p1", "s-1", "a1", "Explore", 0)
  tracker.started("w1:p1", "s-1", "a2", "Plan", MIN_MS)
  expect(tracker.running("w1:p1", "s-1", 15 * MIN_MS)).toEqual(["Explore", "Plan"])
  expect(tracker.running("w1:p1", "s-1", 15 * MIN_MS + 1)).toEqual(["Plan"])
  expect(tracker.running("w1:p1", "s-1", 16 * MIN_MS + 1)).toEqual([])
})

test("a sign of life from the run keeps its helpers", () => {
  const tracker = createSubagentTracker()
  tracker.started("w1:p1", "s-1", "a1", "Explore", 0)
  tracker.started("w1:p2", "s-2", "a2", "Plan", 0)
  tracker.touch("w1:p1", 10 * MIN_MS)
  tracker.touch("w9:p9", 10 * MIN_MS)
  expect(tracker.running("w1:p1", "s-1", 20 * MIN_MS)).toEqual(["Explore"])
  expect(tracker.running("w1:p2", "s-2", 20 * MIN_MS)).toEqual([])
})

test("details carry the named type", () => {
  const tracker = createSubagentTracker()
  tracker.started("w1:p1", "s-1", "a1", "Find x", 0, { task: "Find x", type: "Explore" })
  expect(tracker.details("w1:p1", "s-1", 1)).toEqual([{ id: "a1", type: "Explore", task: "Find x" }])
})

test("entries from a different session are hidden", () => {
  const tracker = createSubagentTracker()
  tracker.started("w1:p1", "s-old", "a1", "Explore", 0)
  tracker.started("w1:p1", "s-new", "a2", "Plan", 1)
  expect(tracker.running("w1:p1", "s-new", 2)).toEqual(["Plan"])
})

test("a null session on either side means no session filtering", () => {
  const tracker = createSubagentTracker()
  tracker.started("w1:p1", null, "a1", "Explore", 0)
  tracker.started("w1:p1", "s-1", "a2", "Plan", 1)
  expect(tracker.running("w1:p1", "s-2", 2)).toEqual(["Explore"])
  const other = createSubagentTracker()
  other.started("w1:p1", "s-1", "a1", "Explore", 0)
  other.started("w1:p1", "s-2", "a2", "Plan", 1)
  expect(other.running("w1:p1", null, 2)).toEqual(["Explore", "Plan"])
})

test("a start prunes expired entries in every pane", () => {
  const tracker = createSubagentTracker()
  tracker.started("w1:p1", "s-1", "a1", "Explore", 0)
  tracker.started("w1:p2", "s-2", "a2", "Plan", 15 * MIN_MS + 1)
  // Asking with an earlier time shows the entry is gone, not just filtered by age.
  expect(tracker.running("w1:p1", "s-1", 1)).toEqual([])
  expect(tracker.running("w1:p2", "s-2", 15 * MIN_MS + 2)).toEqual(["Plan"])
})

test("a pane keeps at most 50 entries, dropping the oldest", () => {
  const tracker = createSubagentTracker()
  for (let i = 0; i < 52; i++) tracker.started("w1:p1", "s-1", `a${i}`, `type-${i}`, i)
  const running = tracker.running("w1:p1", "s-1", 60)
  expect(running).toHaveLength(50)
  expect(running[0]).toBe("type-2")
  expect(running[49]).toBe("type-51")
  tracker.started("w1:p1", "s-1", "a51", "type-51", 61)
  expect(tracker.running("w1:p1", "s-1", 62)).toHaveLength(50)
})

test("a pane emptied by stops starts a fresh list", () => {
  const tracker = createSubagentTracker()
  tracker.started("w1:p1", "s-1", "a1", "Explore", 0)
  tracker.stopped("w1:p1", "a1")
  tracker.started("w1:p1", "s-1", "a2", "Plan", 1)
  expect(tracker.running("w1:p1", "s-1", 2)).toEqual(["Plan"])
})

test("details carry task and model when given, and follow running order", () => {
  const tracker = createSubagentTracker()
  tracker.started("w1:p1", "s-1", "a1", "Explore", 0, { task: "Map settings", model: "haiku" })
  tracker.started("w1:p1", "s-1", "a2", "Plan", 1)
  tracker.started("w1:p1", "s-2", "a3", "Other", 1)
  expect(tracker.details("w1:p1", "s-1", 2)).toEqual([{ id: "a1", task: "Map settings", model: "haiku" }, { id: "a2" }])
})
