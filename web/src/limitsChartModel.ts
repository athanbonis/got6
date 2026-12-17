import { formatClock } from "./format.js"
import { isRecord } from "../../src/shared/guards.js"
import type { LimitsHistoryAccount, LimitsSample } from "../../src/shared/limitsHistory.js"

const HOUR_MS = 3_600_000
const DAY_MS = 24 * HOUR_MS
export const CHART_DAYS = 7
// A line is not drawn across a longer silence than one 5-hour window.
export const GAP_MS = 5.5 * HOUR_MS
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
  // Lines in a 0..100 box (y down), one per stretch without a long gap.
  paths: string[]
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

// The 5-hour window percent over the last 7 days as a line; samples may come in any order.
export function chartModel(samples: readonly LimitsSample[], now: number): ChartModel {
  const from = now - CHART_DAYS * DAY_MS
  const x = (at: number): number => round(((at - from) / (now - from)) * 100)
  const y = (percent: number): number => round(100 - Math.min(100, Math.max(0, percent)))
  const points = samples.filter((sample) => sample.fiveHour !== null && sample.at >= from && sample.at <= now).sort((a, b) => a.at - b.at)
  const paths: string[] = []
  let run: string[] = []
  let lastAt = 0
  const close = (): void => {
    if (run.length >= 2) paths.push(run.join(" "))
    run = []
  }
  for (const point of points) {
    if (run.length > 0 && point.at - lastAt > GAP_MS) close()
    run.push(`${run.length === 0 ? "M" : "L"}${x(point.at)} ${y(point.fiveHour ?? 0)}`)
    lastAt = point.at
  }
  close()
  // A day cut short at either end has no room for its name.
  const days = dayStarts(from, now).flatMap((start) => {
    const [begin, end] = [Math.max(start, from), Math.min(start + DAY_MS, now)]
    return x(end) - x(begin) < MIN_DAY_WIDTH ? [] : [{ label: WEEKDAYS[new Date(start).getDay()], left: x((begin + end) / 2) }]
  })
  return { paths, grid: [100, 50, 0].map((percent) => ({ label: `${percent}%`, top: 100 - percent })), days }
}

// The time of day for today, "Mon" and the time otherwise; in the device's clock format.
export function sinceText(at: number, now: number): string {
  const date = new Date(at)
  const clock = formatClock(date.toISOString())
  return new Date(now).toDateString() === date.toDateString() ? clock : `${WEEKDAYS[date.getDay()]} ${clock}`
}

// What to show instead of a line while there is not enough of it: null when the chart can be drawn.
export function collectingText(samples: readonly LimitsSample[], now: number): string | null {
  const points = samples.filter((sample) => sample.fiveHour !== null)
  if (points.length >= 2) return null
  const first = points.reduce<number | null>((earliest, sample) => (earliest === null || sample.at < earliest ? sample.at : earliest), null)
  return `Collecting since ${sinceText(first ?? now, now)}`
}
