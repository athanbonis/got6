// Tokens used today, counted in memory; it starts again at zero when the app restarts.
// Counts input, output and cache writes; cache reads are left out (they repeat the same context every call).
export interface DailyTokens {
  add(tokens: number, now: number): void
  today(now: number): number
}

const dayOf = (now: number): string => {
  const d = new Date(now)
  return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`
}

export function createDailyTokens(): DailyTokens {
  let day = ""
  let total = 0
  const roll = (now: number): void => {
    const key = dayOf(now)
    if (key !== day) {
      day = key
      total = 0
    }
  }
  return {
    add(tokens, now) {
      if (!Number.isFinite(tokens) || tokens <= 0) return
      roll(now)
      total += Math.round(tokens)
    },
    today(now) {
      roll(now)
      return total
    },
  }
}
