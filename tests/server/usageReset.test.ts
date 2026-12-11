import { expect, test } from "vitest"
import { changedWindows, planReplaces } from "../../src/server/usage/usage.js"

const w = (percent: number, resetsAt: number) => ({ percent, resetsAt })

test("a plan reading replaces a higher value in the same window, as after a usage reset", () => {
  expect(planReplaces(w(72, 1_000_000), w(0, 1_000_000))).toBe(true)
  expect(planReplaces(null, w(5, 1_000_000))).toBe(true)
})

test("a plan reading for an older window does not replace a newer one", () => {
  expect(planReplaces(w(10, 10_000_000), w(90, 1_000_000))).toBe(false)
})

test("an unchanged plan reading changes nothing", () => {
  expect(planReplaces(w(40, 1_000_000), w(40, 1_000_000))).toBe(false)
})

test("a status line report only carries windows that changed since that pane's last report", () => {
  const before = { fiveHour: w(10, 5), sevenDay: w(72, 9) }
  expect(changedWindows(before, { fiveHour: w(10, 5), sevenDay: w(72, 9) })).toEqual({ fiveHour: null, sevenDay: null })
  expect(changedWindows(before, { fiveHour: w(12, 5), sevenDay: w(72, 9) })).toEqual({ fiveHour: w(12, 5), sevenDay: null })
  expect(changedWindows(undefined, before)).toEqual(before)
})
