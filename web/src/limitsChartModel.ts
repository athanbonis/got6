import { formatClock } from "./format.js"
import { isRecord } from "../../src/shared/guards.js"
import type { LimitsHistoryAccount, LimitsSample } from "../../src/shared/limitsHistory.js"

const HOUR_MS = 3_600_000
const DAY_MS = 24 * HOUR_MS
export const CHART_DAYS = 7
export const WINDOW_MS = 5 * HOUR_MS
// Two sources can round one reset time differently; a reset this much later is a new window.
const SAME_WINDOW_MS = 2 * 60_000
// Narrowest slice of the chart, in percent, that still gets its weekday.
const MIN_DAY_WIDTH = 8
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]

function isSample(value: unknown): value is LimitsSample {
  const number = (field: unknown): boolean => field === null || (typeof field === "number" && Number.isFinite(field))
  return isRecord(value) && typeof value.at === "number" && typeof value.account === "string" && number(value.fiveHour) && number(value.fiveHourResetsAt) && number(value.sevenDay)
}

// The history reply per account label; null when it is broken.
export function readLimitsHistory(body: unknown): { now: number; accounts: LimitsHistoryAccount[] } | null {
  if (!isRecord(body) || typeof body.now !== "number" || !Array.isArray(body.accounts)) return null
  const accounts: LimitsHistoryAccount[] = []
  for (const entry of body.accounts) {
    if (!isRecord(entry) || typeof entry.account !== "string" || !Array.isArray(entry.samples) || !entry.samples.every(isSample)) return null
    accounts.push({ account: entry.account, samples: entry.samples })
  }
  return { now: body.now, accounts }
}

export interface ChartModel {
  // One thin bar per 5-hour window: its centre (percent of the width) and its peak (percent of the height).
  bars: { left: number; percent: number }[]
  // Gridlines: 0, 50 and 100 percent; top is in percent of the height.
  grid: { label: string; top: number }[]
  // Weekday names centred on their day; left is in percent of the width.
  days: { label: string; left: number }[]
}

const round = (value: number): number => Math.round(value * 100) / 100

// Local midnights from the one at or before `from` up to `to`.
function dayStarts(from: number, to: number): number[] {
  const first = new Date(from)
  const starts: number[] = []
  for (let day = new Date(first.getFullYear(), first.getMonth(), first.getDate()); day.getTime() < to; day = new Date(day.getFullYear(), day.getMonth(), day.getDate() + 1)) starts.push(day.getTime())
  return starts
}

// Each window's peak percent and reset time. Readings are grouped by the reset time they carry
// (the line written at a reset holds the old window's peak, so it joins the old window).
export function windowPeaks(samples: readonly LimitsSample[]): { resetsAt: number; peak: number }[] {
  const windows: { resetsAt: number; peak: number }[] = []
  const points = samples.filter((sample) => sample.fiveHour !== null && sample.fiveHourResetsAt !== null).sort((a, b) => a.at - b.at)
  for (const point of points) {
    const resetsAt = point.fiveHourResetsAt ?? 0
    const peak = Math.min(100, Math.max(0, point.fiveHour ?? 0))
    const last = windows.at(-1)
    if (last !== undefined && Math.abs(resetsAt - last.resetsAt) < SAME_WINDOW_MS) last.peak = Math.max(last.peak, peak)
    else windows.push({ resetsAt, peak })
  }
  return windows
}

// The 5-hour window peaks over the last 7 days as thin bars; samples may come in any order.
// A bar sits in the middle of its window; the running window ends at now, so its bar shows the peak so far.
export function chartModel(samples: readonly LimitsSample[], now: number): ChartModel {
  const from = now - CHART_DAYS * DAY_MS
  const x = (at: number): number => round(((at - from) / (now - from)) * 100)
  const inRange = samples.filter((sample) => sample.at >= from && sample.at <= now)
  const bars = windowPeaks(inRange).flatMap(({ resetsAt, peak }) => {
    const [begin, end] = [Math.max(resetsAt - WINDOW_MS, from), Math.min(resetsAt, now)]
    return peak <= 0 || end <= begin ? [] : [{ left: x((begin + end) / 2), percent: round(peak) }]
  })
  // A day cut short at either end has no room for its name.
  const days = dayStarts(from, now).flatMap((start) => {
    const [begin, end] = [Math.max(start, from), Math.min(start + DAY_MS, now)]
    return x(end) - x(begin) < MIN_DAY_WIDTH ? [] : [{ label: WEEKDAYS[new Date(start).getDay()], left: x((begin + end) / 2) }]
  })
  return { bars, grid: [100, 50, 0].map((percent) => ({ label: `${percent}%`, top: 100 - percent })), days }
}

// The time of day for today, "Mon" and the time otherwise; in the device's clock format.
export function sinceText(at: number, now: number): string {
  const date = new Date(at)
  const clock = formatClock(date.toISOString())
  return new Date(now).toDateString() === date.toDateString() ? clock : `${WEEKDAYS[date.getDay()]} ${clock}`
}

// What to show instead of bars while there is nothing to draw: null when the chart can be drawn.
// One reading of the 5-hour window is enough for one bar.
export function collectingText(samples: readonly LimitsSample[], now: number): string | null {
  const points = samples.filter((sample) => sample.fiveHour !== null)
  if (points.length >= 1) return null
  const first = points.reduce<number | null>((earliest, sample) => (earliest === null || sample.at < earliest ? sample.at : earliest), null)
  return `Collecting since ${sinceText(first ?? now, now)}`
}
