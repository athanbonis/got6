const MINUTE_MS = 60_000
const MINUTES_PER_HOUR = 60

export function formatWorked(ms: number): string {
  const minutes = Math.floor(ms / MINUTE_MS)
  if (minutes < 1) return "under a minute"
  if (minutes < MINUTES_PER_HOUR) return `${minutes} min`
  const hours = Math.floor(minutes / MINUTES_PER_HOUR)
  const rest = minutes % MINUTES_PER_HOUR
  return rest === 0 ? `${hours} h` : `${hours} h ${rest} min`
}

const HOURS_PER_DAY = 24

export function durationWords(ms: number): string {
  const minutes = Math.floor(ms / MINUTE_MS)
  if (minutes < 1) return "under a min"
  if (minutes < MINUTES_PER_HOUR) return `${minutes} min`
  const hours = Math.floor(minutes / MINUTES_PER_HOUR)
  if (hours < HOURS_PER_DAY) return `${hours} h`
  return `${Math.floor(hours / HOURS_PER_DAY)} d`
}

const CACHE_LIMIT = 5000
const clocks = new Map<string, string>()
const fullTimes = new Map<string, string>()

// The list re-renders on every poll; a timestamp's wording never changes, so it is built once.
function cached(cache: Map<string, string>, at: string, make: () => string): string {
  const hit = cache.get(at)
  if (hit !== undefined) return hit
  if (cache.size >= CACHE_LIMIT) cache.clear()
  const value = make()
  cache.set(at, value)
  return value
}

export function formatClock(at: string): string {
  return cached(clocks, at, () => new Date(at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }))
}

// Got6's own lines end with a 24-hour time (", 08:30." or " at 03:10."): shown in the device's format, like every other time.
export function withDeviceClock(text: string): string {
  return text.replace(/ ([01]\d|2[0-3]):([0-5]\d)(\.?)$/, (_, hour: string, minute: string, stop: string) => {
    const time = formatClock(new Date(2026, 0, 1, Number(hour), Number(minute)).toISOString()).replace(/\s/g, "\u00a0")
    // "π.μ." already ends with a dot.
    return ` ${time}${time.endsWith(".") ? "" : stop}`
  })
}

export function formatFull(at: string): string {
  return cached(fullTimes, at, () => new Date(at).toLocaleString())
}

export function formatTime(at: string, now: Date = new Date()): string {
  const date = new Date(at)
  const time = date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
  if (date.toDateString() === now.toDateString()) return time
  return `${date.toLocaleDateString([], { month: "short", day: "numeric" })}, ${time}`
}
