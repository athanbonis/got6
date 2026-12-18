import { isRecord } from "../../shared/guards.js"
import type { GhResult } from "../core/gh.js"

// What `gh auth status --json hosts` says about the sign-in. Plain `gh auth status` reports a rate limit as an
// invalid token, so only an HTTP 401 or no account at all counts as signed out; anything else is "no answer" (null).
export const GH_AUTH_JSON_ARGS: readonly string[] = ["auth", "status", "--json", "hosts"]
export const GH_AUTH_PLAIN_ARGS: readonly string[] = ["auth", "status"]

export function ghTooOld(result: GhResult): boolean {
  return result.code !== 0 && /unknown flag/i.test(result.stderr)
}

export function readGhAuth(result: GhResult): boolean | null {
  let parsed: unknown
  try {
    parsed = JSON.parse(result.stdout)
  } catch {
    return null
  }
  if (!isRecord(parsed) || !isRecord(parsed.hosts)) return null
  const accounts = Object.values(parsed.hosts).flatMap((list) => (Array.isArray(list) ? list.filter(isRecord) : []))
  if (accounts.length === 0) return false
  const active = accounts.filter((account) => account.active === true)
  if (active.length === 0) return null
  if (active.some((account) => account.state === "success")) return true
  const all401 = active.every((account) => typeof account.error === "string" && account.error.includes("HTTP 401"))
  return all401 ? false : null
}
