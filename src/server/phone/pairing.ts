import { createHash, randomInt, timingSafeEqual } from "node:crypto"
import type { DeviceScope } from "../../shared/phone.js"

// One pairing code at a time, in memory only, never logged.

export const PAIRING_TTL_MS = 2 * 60_000
// Failed tries per address in the window; then that address is paused until the oldest one leaves it.
export const PAIRING_TRIES = 5
export const PAIRING_WINDOW_MS = 60 * 60_000
// Wrong tries on one code from all addresses; then the code ends and the owner makes a new one.
export const CODE_WRONG_MAX = 10
// Failed tries from all addresses in the window; then pairing pauses for everyone (start still works).
export const PAIRING_GLOBAL_WRONG = 20
export const CODE_LENGTH = 8
// Base32 without 0/O and 1/I/L, so a typed code is hard to get wrong.
const ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"
// Addresses kept at most; past it the oldest go.
const MAX_ADDRESSES = 1000

export type StartResult = { ok: true; code: string; expiresAt: number; scope: DeviceScope }
// refused: wrong, used up, expired or none at all; one reply, so a prober can't tell a code is live.
// pauses: this failure paused the address ("address") or everyone ("all"), for the log.
export type RedeemResult = { ok: true; scope: DeviceScope } | { ok: false; error: "refused"; pauses?: "address" | "all" } | { ok: false; error: "paused"; until: number }

export interface PairingStatus {
  expiresAt: number
  scope: DeviceScope
  triesLeft: number
}

export interface Pairing {
  // Desktop only: a new code replaces any live one. Never paused. The device that uses it gets this scope.
  start(scope: DeviceScope): StartResult
  cancel(): void
  // True once for the live code. Every failure counts against the address, and a wrong one against the code.
  redeem(given: string, ip: string): RedeemResult
  status(): PairingStatus | null
  // Pairing paused for everyone after many failures; null when not.
  pausedUntil(): number | null
}

// Spaces, dashes and case don't matter when typing.
export function normalCode(text: string): string {
  return text.toUpperCase().replace(/[\s-]/g, "")
}

function digest(text: string): Buffer {
  return createHash("sha256").update(text).digest()
}

export function createPairing(now: () => number = Date.now): Pairing {
  let live: { code: string; expiresAt: number; wrong: number; scope: DeviceScope } | null = null
  const byAddress = new Map<string, number[]>()
  let all: number[] = []
  const current = () => {
    if (live !== null && now() >= live.expiresAt) live = null
    return live
  }
  const recent = (times: readonly number[]): number[] => times.filter((at) => now() - at < PAIRING_WINDOW_MS)
  // When a list of failures stops pausing: once the oldest leaves the window.
  const pausedBy = (times: number[], max: number): number | null => (times.length >= max ? (times[0] ?? 0) + PAIRING_WINDOW_MS : null)
  const globalPause = (): number | null => {
    all = recent(all)
    return pausedBy(all, PAIRING_GLOBAL_WRONG)
  }
  const failed = (ip: string): RedeemResult => {
    const times = [...recent(byAddress.get(ip) ?? []), now()]
    byAddress.delete(ip)
    byAddress.set(ip, times)
    if (byAddress.size > MAX_ADDRESSES) byAddress.delete(byAddress.keys().next().value ?? "")
    all.push(now())
    if (globalPause() !== null && all.length === PAIRING_GLOBAL_WRONG) return { ok: false, error: "refused", pauses: "all" }
    return times.length === PAIRING_TRIES ? { ok: false, error: "refused", pauses: "address" } : { ok: false, error: "refused" }
  }
  return {
    start(scope) {
      let code = ""
      for (let i = 0; i < CODE_LENGTH; i++) code += ALPHABET[randomInt(ALPHABET.length)]
      live = { code, expiresAt: now() + PAIRING_TTL_MS, wrong: 0, scope: scope === "full" ? "full" : "lead" }
      return { ok: true, code, expiresAt: live.expiresAt, scope: live.scope }
    },
    cancel() {
      live = null
    },
    redeem(given, ip) {
      const mine = pausedBy(recent(byAddress.get(ip) ?? []), PAIRING_TRIES)
      const everyone = globalPause()
      const until = Math.max(mine ?? 0, everyone ?? 0)
      if (until > 0) return { ok: false, error: "paused", until }
      const code = current()
      if (code === null) return failed(ip)
      // Same-length digests, so the compare takes the same time whatever was typed.
      if (timingSafeEqual(digest(normalCode(given)), digest(code.code))) {
        live = null
        return { ok: true, scope: code.scope }
      }
      code.wrong++
      if (code.wrong >= CODE_WRONG_MAX) live = null
      return failed(ip)
    },
    status() {
      const code = current()
      return code === null ? null : { expiresAt: code.expiresAt, scope: code.scope, triesLeft: CODE_WRONG_MAX - code.wrong }
    },
    pausedUntil() {
      return globalPause()
    },
  }
}
