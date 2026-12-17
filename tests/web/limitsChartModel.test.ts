import { expect, test } from "vitest"
import { formatClock } from "../../web/src/format.js"
import { chartModel, collectingText, readLimitsHistory, sinceText } from "../../web/src/limitsChartModel.js"

const HOUR = 3_600_000
const DAY = 24 * HOUR
// A Thursday at 12:00, local time.
const NOW = new Date(2026, 11, 17, 12, 0).getTime()
const clock = (at: number): string => formatClock(new Date(at).toISOString())
const sample = (at: number, fiveHour: number | null) => ({ at, account: "Work", fiveHour, fiveHourResetsAt: at + HOUR, sevenDay: 10 })

test("the line runs left to right, 100% at the top, and breaks over a long silence", () => {
  const model = chartModel([sample(NOW - 7 * DAY, 0), sample(NOW - 3.5 * DAY, 50), sample(NOW - 3.5 * DAY + HOUR, 100), sample(NOW - 2 * HOUR, 10), sample(NOW, 0)], NOW)
  expect(model.paths).toHaveLength(2)
  expect(model.paths[0]).toBe("M50 50 L50.6 0")
  expect(model.paths[1]).toBe("M98.81 90 L100 100")
  expect(model.grid).toEqual([{ label: "100%", top: 0 }, { label: "50%", top: 50 }, { label: "0%", top: 100 }])
})

test("samples in any order, out of range or without a 5-hour value are handled", () => {
  const model = chartModel([sample(NOW, 30), sample(NOW - 8 * DAY, 90), sample(NOW - HOUR, null), sample(NOW - 2 * HOUR, 20), sample(NOW + DAY, 50)], NOW)
  expect(model.paths).toEqual(["M98.81 80 L100 70"])
  expect(chartModel([], NOW).paths).toEqual([])
  expect(chartModel([sample(NOW - HOUR, 250), sample(NOW, -5)], NOW).paths).toEqual(["M99.4 0 L100 100"])
})

test("weekday names sit on their day; a half day or less has none", () => {
  const model = chartModel([], NOW)
  expect(model.days.map((day) => day.label)).toEqual(["Fri", "Sat", "Sun", "Mon", "Tue", "Wed"])
  expect(model.days.every((day) => day.left > 0 && day.left < 100)).toBe(true)
  const early = chartModel([], new Date(2026, 11, 17, 1, 0).getTime())
  expect(early.days.at(-1)?.label).not.toBe("Thu")
})

test("while there is nothing to draw it says since when", () => {
  expect(collectingText([], NOW)).toBe(`Collecting since ${clock(NOW)}`)
  expect(collectingText([sample(NOW - 2 * HOUR, 5)], NOW)).toBe(`Collecting since ${clock(NOW - 2 * HOUR)}`)
  expect(collectingText([sample(NOW - DAY, 5)], NOW)).toBe(`Collecting since Wed ${clock(NOW)}`)
  expect(collectingText([sample(NOW - 2 * HOUR, 5), sample(NOW - HOUR, 6)], NOW)).toBeNull()
  expect(collectingText([sample(NOW - 2 * HOUR, null), sample(NOW - HOUR, null)], NOW)).toBe(`Collecting since ${clock(NOW)}`)
  expect(sinceText(NOW - 5 * 60_000, NOW)).toBe(clock(NOW - 5 * 60_000))
})

test("the reply is read when well formed and null otherwise", () => {
  const ok = { now: NOW, accounts: [{ account: "Work", samples: [sample(NOW, 5)] }] }
  expect(readLimitsHistory(ok)).toEqual(ok)
  expect(readLimitsHistory({})).toBeNull()
  expect(readLimitsHistory({ now: NOW, accounts: [{ account: "Work", samples: [{ at: "x" }] }] })).toBeNull()
  expect(readLimitsHistory({ now: NOW, accounts: [{ account: 3, samples: [] }] })).toBeNull()
})
