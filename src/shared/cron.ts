// Five-field cron (minute hour day-of-month month day-of-week) in the computer's local time. Pure.
// Supports *, lists, ranges and steps; no names. When both day fields are set, either one matches (as cron does).

export interface Cron {
  minutes: number[]
  hours: number[]
  days: number[]
  months: number[]
  weekdays: number[]
  anyDay: boolean
  anyWeekday: boolean
}

const MAX_SEARCH_DAYS = 400

function expand(field: string, min: number, max: number): number[] | null {
  const out = new Set<number>()
  for (const part of field.split(",")) {
    const [range = "", stepText, extra] = part.split("/")
    if (extra !== undefined || part === "") return null
    const step = stepText === undefined ? 1 : Number(stepText)
    if (!Number.isInteger(step) || step < 1 || (stepText !== undefined && !/^\d+$/.test(stepText))) return null
    let from: number
    let to: number
    if (range === "*") {
      from = min
      to = max
    } else {
      const [a = "", b, more] = range.split("-")
      if (more !== undefined || !/^\d+$/.test(a) || (b !== undefined && !/^\d+$/.test(b))) return null
      from = Number(a)
      to = b === undefined ? (stepText === undefined ? from : max) : Number(b)
    }
    if (from < min || to > max || from > to) return null
    for (let value = from; value <= to; value += step) out.add(value)
  }
  return [...out].sort((x, y) => x - y)
}

export function parseCron(text: string): Cron | null {
  const fields = text.trim().split(/\s+/)
  if (fields.length !== 5) return null
  const [m, h, d, mo, w] = fields as [string, string, string, string, string]
  const minutes = expand(m, 0, 59)
  const hours = expand(h, 0, 23)
  const days = expand(d, 1, 31)
  const months = expand(mo, 1, 12)
  const rawWeek = expand(w, 0, 7)
  if (!minutes || !hours || !days || !months || !rawWeek) return null
  const weekdays = [...new Set(rawWeek.map((day) => day % 7))].sort((x, y) => x - y)
  return { minutes, hours, days, months, weekdays, anyDay: d === "*", anyWeekday: w === "*" }
}

function dayMatches(cron: Cron, date: Date): boolean {
  if (!cron.months.includes(date.getMonth() + 1)) return false
  const dom = cron.days.includes(date.getDate())
  const dow = cron.weekdays.includes(date.getDay())
  if (cron.anyDay && cron.anyWeekday) return true
  if (cron.anyDay) return dow
  if (cron.anyWeekday) return dom
  return dom || dow
}

// The first run strictly after the given time, or null when none in the next 400 days. A time skipped by a
// daylight-saving jump runs at the shifted time; a repeated one runs once (the first).
export function nextAfter(cron: Cron, afterMs: number): number | null {
  const start = new Date(afterMs)
  for (let offset = 0; offset < MAX_SEARCH_DAYS; offset++) {
    const day = new Date(start.getFullYear(), start.getMonth(), start.getDate() + offset)
    if (!dayMatches(cron, day)) continue
    for (const hour of cron.hours) {
      for (const minute of cron.minutes) {
        const at = new Date(day.getFullYear(), day.getMonth(), day.getDate(), hour, minute).getTime()
        if (at > afterMs) return at
      }
    }
  }
  return null
}

// The shortest gap between the next `count` runs, in ms; null when fewer than two runs exist.
export function shortestGap(cron: Cron, fromMs: number, count = 60): number | null {
  let last = nextAfter(cron, fromMs)
  let shortest: number | null = null
  for (let i = 1; i < count && last !== null; i++) {
    const next = nextAfter(cron, last)
    if (next === null) break
    shortest = shortest === null ? next - last : Math.min(shortest, next - last)
    last = next
  }
  return shortest
}
