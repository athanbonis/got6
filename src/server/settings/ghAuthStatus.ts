import { isRecord } from "../../shared/guards.js"
import type { GhResult } from "../core/gh.js"

// What `gh auth status --json hosts` says about the sign-in. true: signed in. false: signed out (no account, or GitHub said 401).
// null: no answer (rate limit, network, timeout, unreadable output). gh exits 0 here even when a token fails, and keeps its error.
export const GH_AUTH_JSON_ARGS = ["auth", "status", "--json", "hosts"]
export const GH_AUTH_PLAIN_ARGS = ["auth", "status"]

// gh too old for --json.
export function isOldGh(result: GhResult): boolean {
  return result.code !== 0 && /unknown flag/i.test(result.stderr)
}

function parse(stdout: string): unknown {
  try {
    return JSON.parse(stdout)
  } catch {
    return null
  }
}

export function readGhAuth(result: GhResult): boolean | null {
  const data = parse(result.stdout)
  if (!isRecord(data) || !isRecord(data.hosts)) return null
  const accounts = Object.values(data.hosts).flatMap((list) => (Array.isArray(list) ? list.filter(isRecord) : []))
  if (accounts.length === 0) return false
  const active = accounts.filter((account) => account.active === true)
  if (active.length === 0) return null
  if (active.some((account) => account.state === "success")) return true
  const unauthorized = (account: Record<string, unknown>): boolean => typeof account.error === "string" && account.error.includes("HTTP 401")
  return active.every(unauthorized) ? false : null
}
