import { expect, test } from "vitest"
import { formatClock } from "../../web/src/format.js"
import { chartModel, collectingText, readLimitsHistory, sinceText } from "../../web/src/limitsChartModel.js"

const HOUR = 3_600_000
const DAY = 24 * HOUR
// A Thursday at 12:00, local time.
const NOW = new Date(2026, 11, 17, 12, 0).getTime()
const clock = (at: number): string => formatClock(new Date(at).toISOString())
const sample = (at: number, fiveHour: number | null, resetsAt: number | null = at + HOUR) => ({ at, account: "Work", fiveHour, fiveHourResetsAt: resetsAt, sevenDay: 10 })

test("each window is one bar as high as its peak, in the middle of its window", () => {
  const reset = NOW - 3 * DAY
  const model = chartModel([sample(reset - 4 * HOUR, 20, reset), sample(reset - 2 * HOUR, 60, reset), sample(reset - 1 * HOUR, 40, reset + 1000), sample(reset - 3 * HOUR, 10, reset + 5000)], NOW)
  // Reset times within two minutes are one window: peak 60, window from -3d-5h to -3d, middle at -3d-2.5h.
  expect(model.bars).toEqual([{ left: Math.round(((7 * DAY - 3 * DAY - 7_200_000 - 1_800_000 + 0) / (7 * DAY)) * 10000) / 100, percent: 60 }])
  expect(model.grid).toEqual([{ label: "100%", top: 0 }, { label: "50%", top: 50 }, { label: "0%", top: 100 }])
})

test("the reset line holds the old peak; the running window shows its peak so far", () => {
  const first = NOW - 8 * HOUR
  const second = NOW + 3 * HOUR
  const model = chartModel([sample(NOW - 7 * HOUR, 90, first), sample(NOW - 2 * HOUR, 15, second), sample(NOW - HOUR, 30, second), sample(NOW, 20, second)], NOW)
  expect(model.bars.map((bar) => bar.percent)).toEqual([90, 30])
  // The running window is cut at now: window start is now-2h, so its middle is now-1h.
  expect(model.bars[1].left).toBeCloseTo(100 - (HOUR / (7 * DAY)) * 100, 1)
})

test("gaps stay empty; out of range, unknown or empty windows draw nothing; peaks are kept in 0..100", () => {
  const model = chartModel([sample(NOW - 5 * DAY, 40, NOW - 5 * DAY + HOUR), sample(NOW - 2 * DAY, 250, NOW - 2 * DAY + HOUR)], NOW)
  expect(model.bars.map((bar) => bar.percent)).toEqual([40, 100])
  expect(model.bars[1].left - model.bars[0].left).toBeCloseTo((3 / 7) * 100, 1)
  const none = [sample(NOW - 8 * DAY, 90), sample(NOW + DAY, 50), sample(NOW - HOUR, null), sample(NOW - HOUR, 0), sample(NOW - HOUR, 50, null)]
  expect(chartModel(none, NOW).bars).toEqual([])
  expect(chartModel([], NOW).bars).toEqual([])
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
  expect(collectingText([sample(NOW - 2 * HOUR, 5)], NOW)).toBeNull()
  expect(collectingText([sample(NOW - 2 * HOUR, null)], NOW)).toBe(`Collecting since ${clock(NOW)}`)
  expect(sinceText(NOW - DAY, NOW)).toBe(`Wed ${clock(NOW - DAY)}`)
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
