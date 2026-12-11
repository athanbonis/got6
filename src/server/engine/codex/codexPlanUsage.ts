import path from "node:path"
import { isRecord } from "../../../shared/guards.js"
import type { RunLimits, RunLimitWindow } from "../../headless.js"
import type { PlanUsageDeps, PlanUsageSource } from "../../planUsage.js"

// OpenAI Codex plan usage (beta, untested with the real CLI). Codex has no documented usage endpoint to poll, so the
// windows come only from runs: app-server's account/rateLimits/updated notification (RateLimitSnapshot in
// codex-rs/app-server-protocol/src/protocol/v2/account.rs). The login is never read: only whether its file exists.

// https://learn.chatgpt.com/docs/auth: the login is kept in $CODEX_HOME/auth.json (~/.codex by default), or a key is in the environment.
const AUTH_FILE = "auth.json"
const KEY_ENV = ["OPENAI_API_KEY", "CODEX_API_KEY"]

export function codexHome(env: Readonly<Record<string, string | undefined>>, homedir: string): string {
  const home = env.CODEX_HOME?.trim()
  return home ? home : path.join(homedir, ".codex")
}

// For the setup check. Checks that the login file exists; never opens it.
export async function readCodexSignedIn(deps: Pick<PlanUsageDeps, "env" | "homedir"> & { exists?: (file: string) => Promise<boolean> }): Promise<boolean | null> {
  if (KEY_ENV.some((name) => (deps.env[name] ?? "").trim() !== "")) return true
  if (!deps.exists) return null
  return deps.exists(path.join(codexHome(deps.env, deps.homedir), AUTH_FILE)).catch(() => null)
}

export const CODEX_PLAN_USAGE: PlanUsageSource = {
  // Nothing to poll: the bars fill from the runs' own reports.
  read: async () => ({ status: "unavailable" }),
  signInNote: "Sign in again in Codex",
  signedIn: readCodexSignedIn,
}

const FIVE_HOURS_MAX_MINS = 24 * 60
const SEVEN_DAYS_MIN_MINS = 6 * 24 * 60
// The account's main limit; other ids are per-model extras.
const MAIN_LIMIT = "codex"

type Named = { name: "fiveHour" | "sevenDay"; window: RunLimitWindow }

function readWindow(value: unknown, fallback: "fiveHour" | "sevenDay"): Named | null {
  if (!isRecord(value)) return null
  const { usedPercent, windowDurationMins: mins, resetsAt } = value
  if (typeof usedPercent !== "number" || !Number.isFinite(usedPercent)) return null
  if (typeof resetsAt !== "number" || !Number.isFinite(resetsAt) || resetsAt <= 0) return null
  const name = typeof mins !== "number" ? fallback : mins <= FIVE_HOURS_MAX_MINS ? "fiveHour" : mins >= SEVEN_DAYS_MIN_MINS ? "sevenDay" : null
  if (name === null) return null
  // Unix seconds as documented; a value in milliseconds is taken too.
  const seconds = resetsAt > 1e12 ? resetsAt / 1000 : resetsAt
  return { name, window: { usedPercentage: Math.min(100, Math.max(0, usedPercent)), resetsAt: Math.round(seconds) } }
}

// A rate limit snapshot to the 5-hour and weekly windows, by each window's length; null for none or another limit.
export function codexLimits(snapshot: unknown): RunLimits | null {
  if (!isRecord(snapshot)) return null
  if (snapshot.limitId !== undefined && snapshot.limitId !== null && snapshot.limitId !== MAIN_LIMIT) return null
  const limits: RunLimits = { fiveHour: null, sevenDay: null }
  for (const found of [readWindow(snapshot.primary, "fiveHour"), readWindow(snapshot.secondary, "sevenDay")]) {
    if (found !== null) limits[found.name] = found.window
  }
  return limits.fiveHour === null && limits.sevenDay === null ? null : limits
}

// Reached when Codex says so or a window is full.
export function codexLimitReached(snapshot: unknown): boolean {
  if (!isRecord(snapshot)) return false
  if (snapshot.rateLimitReachedType !== undefined && snapshot.rateLimitReachedType !== null) return true
  return [snapshot.primary, snapshot.secondary].some((window) => isRecord(window) && typeof window.usedPercent === "number" && window.usedPercent >= 100)
}
