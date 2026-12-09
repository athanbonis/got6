import { expect, test } from "vitest"
import { ALERT_THRESHOLDS, crossing } from "../../src/shared/usageAlerts.js"

function run(percents: number[]): (number | null)[] {
  let fired: readonly number[] = []
  return percents.map((percent) => {
    const next = crossing(fired, percent, ALERT_THRESHOLDS)
    fired = next.fired
    return next.alert
  })
}

test("the thresholds are 80 and 95", () => {
  expect(ALERT_THRESHOLDS).toEqual([80, 95])
})

test("fires once when crossing upward and stays quiet while above", () => {
  expect(run([50, 79.9, 80, 85, 94, 95, 99, 100])).toEqual([null, null, 80, null, null, 95, null, null])
})

test("re-arms when the value drops below a threshold", () => {
  expect(run([81, 70, 82])).toEqual([80, null, 80])
  expect(run([96, 90, 96])).toEqual([95, null, 95])
})

test("a jump over both thresholds fires only the higher one", () => {
  expect(run([10, 97, 85, 96])).toEqual([null, 95, null, 95])
})

test("a first value already above a threshold counts as a crossing", () => {
  expect(run([88])).toEqual([80])
})

test("returns the thresholds now passed", () => {
  expect(crossing([], 90, ALERT_THRESHOLDS)).toEqual({ alert: 80, fired: [80] })
  expect(crossing([80, 95], 85, ALERT_THRESHOLDS)).toEqual({ alert: null, fired: [80] })
  expect(crossing([80], 10, ALERT_THRESHOLDS)).toEqual({ alert: null, fired: [] })
})
