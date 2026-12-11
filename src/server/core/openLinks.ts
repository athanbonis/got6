import { randomBytes, timingSafeEqual } from "node:crypto"

export const OPEN_LINK_TTL_MS = 60_000
export const MAX_OPEN_LINKS = 8

export interface OpenLinks {
  // keep: never pushed out by newer keys (the startup link); it still expires.
  issue(keep?: boolean): string
  // True once for a live key; the key is gone after that.
  redeem(key: string): boolean
}

type Pending = { key: Buffer; expires: number; keep: boolean }

// One-time sign-in keys for `got6 open`. Kept in memory only, never logged.
export function createOpenLinks(now: () => number = Date.now, ttlMs: number = OPEN_LINK_TTL_MS, max: number = MAX_OPEN_LINKS): OpenLinks {
  let pending: Pending[] = []
  const prune = (): void => {
    const time = now()
    pending = pending.filter((entry) => entry.expires > time)
  }
  return {
    issue(keep = false) {
      prune()
      const key = randomBytes(32).toString("hex")
      pending.push({ key: Buffer.from(key), expires: now() + ttlMs, keep })
      // Oldest out, so a burst of requests never leaves more than `max` live keys, and never pushes out a kept one.
      if (pending.length > max) {
        const kept = pending.filter((entry) => entry.keep)
        const rest = pending.filter((entry) => !entry.keep)
        pending = [...kept, ...rest.slice(Math.max(0, rest.length - (max - kept.length)))]
      }
      return key
    },
    redeem(key) {
      prune()
      const given = Buffer.from(key)
      let match: Pending | null = null
      for (const entry of pending) {
        if (entry.key.length === given.length && timingSafeEqual(entry.key, given)) match = entry
      }
      if (match === null) return false
      pending = pending.filter((entry) => entry !== match)
      return true
    },
  }
}
