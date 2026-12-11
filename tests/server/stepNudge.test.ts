import { expect, test } from "vitest"
import { createStepNudger, STEPS_NUDGE_TEXT, TOOL_CALLS_BEFORE_NUDGE } from "../../src/server/agentTools/stepNudge.js"

test("nothing before the threshold, one nudge at it, never a second in the same session", () => {
  const nudger = createStepNudger()
  expect(nudger.due("p1:s1", TOOL_CALLS_BEFORE_NUDGE - 1, false)).toBe(false)
  expect(nudger.due("p1:s1", TOOL_CALLS_BEFORE_NUDGE, false)).toBe(true)
  expect(nudger.due("p1:s1", TOOL_CALLS_BEFORE_NUDGE + 5, false)).toBe(false)
})

test("an agent with a list is never nudged, and a new session may be once", () => {
  const nudger = createStepNudger()
  expect(nudger.due("p1:s1", 20, true)).toBe(false)
  expect(nudger.due("p1:s1", 20, false)).toBe(true)
  expect(nudger.due("p1:s2", 20, false)).toBe(true)
  expect(nudger.due("p2:s1", 20, false)).toBe(true)
})

test("the text names the tool", () => {
  expect(STEPS_NUDGE_TEXT).toContain("report_steps")
})
