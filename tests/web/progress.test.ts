import { expect, test } from "vitest"
import type { AgentSteps } from "../../src/shared/types.js"
import { checklistOf, grewNote, minutesText, ringOf, stepLabel, stepPercent } from "../../web/src/progress.js"

test("ringOf: only a working agent with a step list", () => {
  expect(ringOf({ status: "working", steps: { done: 5, total: 8, now: "Writing tests" } })).toEqual({ percent: 63, text: "5/8 \u00b7 Writing tests" })
  expect(ringOf({ status: "working", steps: { done: 2, total: 8 } })?.text).toBe("2/8")
  expect(ringOf({ status: "working" })).toBeNull()
  expect(ringOf({ status: "idle", steps: { done: 2, total: 8 } })).toBeNull()
  // Running helpers count as working.
  expect(ringOf({ status: "idle", subagents: ["Explore"], steps: { done: 2, total: 8 } })?.percent).toBe(25)
})

test("stepPercent: whole percent, null without a list", () => {
  const steps: AgentSteps = { done: 5, total: 11 }
  expect(stepPercent(steps)).toBe(45)
  expect(stepPercent(null)).toBeNull()
  expect(stepPercent({ done: 0, total: 0 })).toBeNull()
})
test("stepLabel tells the truth", () => {
  expect(stepLabel({ done: 5, total: 11 })).toBe("5 of 11 steps")
})

test("grewNote only when the list got longer", () => {
  expect(grewNote({ done: 5, total: 11, grewFrom: 8 })).toBe("list grew from 8")
  expect(grewNote({ done: 5, total: 8 })).toBeNull()
})

test("minutesText", () => {
  expect(minutesText(10_000)).toBe("under a minute")
  expect(minutesText(14 * 60_000)).toBe("14 min")
  expect(minutesText(60 * 60_000)).toBe("1 h")
  expect(minutesText(95 * 60_000)).toBe("1 h 35 min")
})

const items = (states: string): AgentSteps["items"] => [...states].map((c, i) => ({ text: `step ${i + 1}`, state: c === "d" ? "done" : c === "n" ? "now" : "open" }))
const steps = (states: string): AgentSteps => ({ done: [...states].filter((c) => c === "d").length, total: states.length, items: items(states) })
const shown = (list: ReturnType<typeof checklistOf>): string => (list === null ? "none" : list.rows.map((row) => row.state[0]).join("") + `+${list.hidden}`)

test("checklistOf: null without items", () => {
  expect(checklistOf(null, false)).toBeNull()
  expect(checklistOf({ done: 1, total: 3 }, false)).toBeNull()
})

test("checklistOf: short lists show whole, first open step is current when none is", () => {
  expect(shown(checklistOf(steps("ddoo"), false))).toBe("ddno+0")
  expect(shown(checklistOf(steps("dno"), false))).toBe("dno+0")
})

test("checklistOf: long lists keep two done above the current and fold the rest", () => {
  expect(shown(checklistOf(steps("ddddnoooooo"), false))).toBe("ddnooo+5")
  expect(checklistOf(steps("ddddnoooooo"), false)?.rows[0]?.text).toBe("step 3")
  expect(shown(checklistOf(steps("noooooooo"), false))).toBe("nooooo+3")
  expect(shown(checklistOf(steps("ddddddddon"), false))).toBe("ddddon+4")
  expect(shown(checklistOf(steps("dddddddd"), false))).toBe("dddddd+2")
  expect(shown(checklistOf(steps("ddddnoooooo"), true))).toBe("ddddnoooooo+0")
})
