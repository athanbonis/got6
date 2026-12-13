import { isRecord } from "../../../shared/guards.js"
import type { AccountStatus } from "../../../shared/accounts.js"

// Claude Code's own sign-in commands, for multiple accounts (beta). Both run with the account's CLAUDE_CONFIG_DIR.
// `claude auth login` prints "Opening browser to sign in…", the claude.ai authorize link (an OSC-8 hyperlink) and a
// paste prompt; it opens the browser itself and exits 0 once the owner approved. Got6 never writes to its input.
// `claude auth status --json` is read-only; only loggedIn, email, the plan and loginExpiresAt are kept (never the org).

export const CLAUDE_LOGIN = { command: "claude", args: ["auth", "login"], hosts: ["claude.ai", "anthropic.com"] } as const

const MAX_OUTPUT = 64 * 1024
const EMAIL = /^[^\s@<>"]{1,64}@[^\s@<>"]{1,190}$/
const PLAN = /^[A-Za-z0-9][A-Za-z0-9 _-]{0,39}$/

function expiry(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value) && value > 0) return value < 1e12 ? Math.round(value * 1000) : Math.round(value)
  if (typeof value === "string" && value.length <= 64) {
    const at = Date.parse(value)
    return Number.isFinite(at) ? at : null
  }
  return null
}

// Keeps only the four fields; everything else in the output (orgName, orgId, ...) is dropped here.
export function parseClaudeAuthStatus(output: string): AccountStatus | null {
  if (output.length > MAX_OUTPUT) return null
  const start = output.indexOf("{")
  const end = output.lastIndexOf("}")
  if (start < 0 || end <= start) return null
  let value: unknown
  try {
    value = JSON.parse(output.slice(start, end + 1))
  } catch {
    return null
  }
  if (!isRecord(value) || typeof value.loggedIn !== "boolean") return null
  const email = typeof value.email === "string" && EMAIL.test(value.email) ? value.email : null
  const planOf = (v: unknown): string | null => (typeof v === "string" && PLAN.test(v) ? v : null)
  const plan = planOf(value.subscriptionType) ?? planOf(value.planTier)
  if (!value.loggedIn) return { loggedIn: false, email: null, plan: null, expiresAt: null }
  return { loggedIn: true, email, plan, expiresAt: expiry(value.loginExpiresAt) }
}

export const CLAUDE_AUTH_STATUS = { command: "claude", args: ["auth", "status", "--json"], parse: parseClaudeAuthStatus } as const

// ".claude-smt" gives "smt": a login folder kept next to the default ~/.claude. Names only; nothing is opened.
export function claudeAccountFolderLabel(name: string): string | null {
  const found = /^\.claude-([A-Za-z0-9][A-Za-z0-9._-]{0,39})$/.exec(name)
  return found ? found[1]! : null
}
