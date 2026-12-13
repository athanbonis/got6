import type { AccountStatus } from "../../shared/accounts.js"

// Multiple accounts (beta): who is signed in to each login folder, in memory only. A read runs the agent's own
// read-only status command (accountLogin.ts runOnce); only AccountStatus's fields are kept. A folder is read again at
// most once a minute, unless a sign-in just ended there (forget).

export const STATUS_MAX_AGE_MS = 60_000

export interface StatusCache {
  // The status for key, read again when older than a minute; null when it cannot be told.
  get(key: string, read: () => Promise<AccountStatus | null>): Promise<AccountStatus | null>
  // The next get reads again (after a sign-in, or when the account was removed).
  forget(key: string): void
}

export function createStatusCache(now: () => number = Date.now, maxAgeMs = STATUS_MAX_AGE_MS): StatusCache {
  const known = new Map<string, { at: number; value: Promise<AccountStatus | null> }>()
  return {
    get(key, read) {
      const found = known.get(key)
      if (found && now() - found.at < maxAgeMs) return found.value
      const value = read().catch(() => null)
      known.set(key, { at: now(), value })
      return value
    },
    forget: (key) => void known.delete(key),
  }
}

// Only the kept fields, whatever the parser gave back; a bad value is left out.
export function keepStatusFields(value: AccountStatus): AccountStatus {
  const text = (v: unknown, max: number): string | null => (typeof v === "string" && v.length > 0 && v.length <= max ? v : null)
  return {
    loggedIn: value.loggedIn === true,
    email: value.loggedIn === true ? text(value.email, 254) : null,
    plan: value.loggedIn === true ? text(value.plan, 40) : null,
    expiresAt: value.loggedIn === true && typeof value.expiresAt === "number" && Number.isFinite(value.expiresAt) ? value.expiresAt : null,
    ...(value.usage === "unavailable" && value.loggedIn === true ? { usage: "unavailable" as const } : {}),
  }
}

// macOS: Claude Code and others may keep the login in the Keychain, where the plan-usage source cannot read it. When the
// agent says it is signed in but the source cannot tell (null), the page says usage is not available, not "signed out".
export async function withUsageNote(status: AccountStatus | null, platform: NodeJS.Platform, usageSignedIn: (() => Promise<boolean | null>) | undefined): Promise<AccountStatus | null> {
  if (status === null || !status.loggedIn || platform !== "darwin" || usageSignedIn === undefined) return status
  const readable = await usageSignedIn().catch(() => false)
  return readable === null ? { ...status, usage: "unavailable" } : status
}
