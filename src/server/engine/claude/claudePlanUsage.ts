import path from "node:path"
import { isRecord } from "../../../shared/guards.js"
import type { LimitWindow } from "../../../shared/types.js"
import type { PlanReading, PlanUsageDeps, PlanUsageSource, PlanWindows } from "../../planUsage.js"

// Claude Code plan usage. UNDOCUMENTED: Anthropic does not publish this endpoint; it is the one
// Claude Code's own /usage screen and community widgets call, and it can change without notice.
// Read-only: the login file is never written and the token is never refreshed.
export const CLAUDE_USAGE_URL = "https://api.anthropic.com/api/oauth/usage"
const OAUTH_BETA = "oauth-2025-04-20"
const CREDENTIALS_FILE = ".credentials.json"
const MAX_CREDENTIALS_BYTES = 64 * 1024
const MAX_RESPONSE_CHARS = 64 * 1024
const TIMEOUT_MS = 15_000
// Treat a token this close to expiry as expired, so a request never races it.
const EXPIRY_MARGIN_MS = 60_000

export function claudeCredentialsPath(env: Readonly<Record<string, string | undefined>>, homedir: string): string {
  const configDir = env.CLAUDE_CONFIG_DIR?.trim()
  return path.join(configDir ? configDir : path.join(homedir, ".claude"), CREDENTIALS_FILE)
}

export type ClaudeLogin = { token: string } | "signedOut"

export function parseClaudeLogin(text: string | null, now: number): ClaudeLogin {
  if (text === null) return "signedOut"
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch {
    return "signedOut"
  }
  const oauth = isRecord(value) ? value.claudeAiOauth : null
  if (!isRecord(oauth) || typeof oauth.accessToken !== "string" || oauth.accessToken === "") return "signedOut"
  if (typeof oauth.expiresAt === "number" && oauth.expiresAt - EXPIRY_MARGIN_MS <= now) return "signedOut"
  return { token: oauth.accessToken }
}

// For the setup check: is Claude Code signed in? null when this cannot tell (macOS keeps the login in the Keychain).
// A key or cloud provider in the environment counts as signed in. An expired token still counts: Claude Code refreshes it.
export function claudeSignedIn(text: string | null, env: Readonly<Record<string, string | undefined>>, platform: NodeJS.Platform): boolean | null {
  if (["ANTHROPIC_API_KEY", "CLAUDE_CODE_USE_BEDROCK", "CLAUDE_CODE_USE_VERTEX"].some((name) => (env[name] ?? "").trim() !== "")) return true
  if (text === null) return platform === "darwin" ? null : false
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch {
    return null
  }
  const oauth = isRecord(value) ? value.claudeAiOauth : null
  return isRecord(oauth) && ((typeof oauth.accessToken === "string" && oauth.accessToken !== "") || (typeof oauth.refreshToken === "string" && oauth.refreshToken !== ""))
}

// Reads only the login file; never runs claude.
export async function readClaudeSignedIn(deps: Pick<PlanUsageDeps, "env" | "homedir" | "platform" | "readFile">): Promise<boolean | null> {
  const text = await deps.readFile(claudeCredentialsPath(deps.env, deps.homedir), MAX_CREDENTIALS_BYTES).catch(() => null)
  return claudeSignedIn(text, deps.env, deps.platform)
}

function parseWindow(value: unknown): LimitWindow | null | undefined {
  if (value === null || value === undefined) return null
  if (!isRecord(value)) return undefined
  const { utilization, resets_at: resetsAt } = value
  if (typeof utilization !== "number" || !Number.isFinite(utilization)) return undefined
  // An unused window has no reset time yet; it shows nothing, like a status line without it.
  if (resetsAt === null) return null
  if (typeof resetsAt !== "string") return undefined
  const ms = Date.parse(resetsAt)
  if (!Number.isFinite(ms)) return undefined
  // Whole seconds, to match the reset times the status line reports.
  return { percent: Math.min(100, Math.max(0, utilization)), resetsAt: Math.round(ms / 1000) * 1000 }
}

export function parseClaudeUsage(text: string): PlanWindows | null {
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch {
    return null
  }
  if (!isRecord(value)) return null
  const fiveHour = parseWindow(value.five_hour)
  const sevenDay = parseWindow(value.seven_day)
  if (fiveHour === undefined || sevenDay === undefined) return null
  return { fiveHour, sevenDay }
}

async function readClaudePlanUsage(deps: PlanUsageDeps): Promise<PlanReading> {
  const file = claudeCredentialsPath(deps.env, deps.homedir)
  const text = await deps.readFile(file, MAX_CREDENTIALS_BYTES)
  // On macOS Claude Code keeps the login in the Keychain, which this source does not read.
  if (text === null && deps.platform === "darwin") return { status: "unavailable" }
  const login = parseClaudeLogin(text, deps.now())
  if (login === "signedOut") return { status: "signedOut" }
  let response: Response
  try {
    response = await deps.fetch(CLAUDE_USAGE_URL, {
      method: "GET",
      headers: { Authorization: `Bearer ${login.token}`, "anthropic-beta": OAUTH_BETA, Accept: "application/json" },
      // A redirect could carry the token to another host.
      redirect: "error",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    })
  } catch {
    return { status: "failed" }
  }
  if (response.status === 401 || response.status === 403) return { status: "signedOut" }
  if (!response.ok) return { status: "failed" }
  let body: string
  try {
    body = await response.text()
  } catch {
    return { status: "failed" }
  }
  if (body.length > MAX_RESPONSE_CHARS) return { status: "failed" }
  const windows = parseClaudeUsage(body)
  return windows === null ? { status: "failed" } : { status: "ok", windows }
}

export const CLAUDE_PLAN_USAGE: PlanUsageSource = {
  read: readClaudePlanUsage,
  signInNote: "Sign in to Claude Code",
  signedIn: readClaudeSignedIn,
}
