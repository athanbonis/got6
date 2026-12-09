// Multiple accounts (beta): the pure rules. Agent-neutral. The default account is implicit (null): the agent's usual login.

export interface Account {
  id: string
  label: string
}

export const MAX_ACCOUNT_LABEL = 40
export const MAX_ACCOUNTS_PER_KIND = 8

const ID_SHAPE = /^[a-z0-9]{6,32}$/

export function isAccountId(value: unknown): value is string {
  return typeof value === "string" && ID_SHAPE.test(value)
}

// A label to store, or null: one line, not empty, not "default", not already used in the kind.
export function checkAccountLabel(value: unknown, taken: readonly string[]): string | null {
  if (typeof value !== "string") return null
  const label = value.replace(/\s+/g, " ").trim()
  if (label === "" || label.length > MAX_ACCOUNT_LABEL) return null
  const key = label.toLowerCase()
  if (key === "default" || taken.some((other) => other.toLowerCase() === key)) return null
  return label
}

// Agent choice, else the space's home account, else the default (null). The lead ignores the space's choice.
// usable says whether an id can still start new work (an account that was removed cannot).
export function resolveAccountId(pick: { agent: string | null; space: string | null; lead?: boolean }, usable: (id: string) => boolean): string | null {
  if (pick.agent !== null && usable(pick.agent)) return pick.agent
  if (pick.lead !== true && pick.space !== null && usable(pick.space)) return pick.space
  return null
}

export interface AccountReading {
  // null is the default account.
  id: string | null
  // The windows' percent and reset time (ms); null when unknown.
  windows: readonly ({ percent: number; resetsAt: number } | null)[]
}

export function isFull(reading: AccountReading | undefined, now: number): boolean {
  return reading !== undefined && reading.windows.some((w) => w !== null && w.percent >= 100 && w.resetsAt > now)
}

// For a new start or handover only: the chosen account, else the next of the kind in list order whose windows are not
// full. Unknown reading counts as usable. All full: the chosen one. A resume of an existing session never calls this.
export function pickAccount(chosen: string | null, order: readonly (string | null)[], readings: readonly AccountReading[], now: number): { id: string | null; moved: boolean } {
  const full = (id: string | null): boolean => isFull(readings.find((r) => r.id === id), now)
  if (!full(chosen)) return { id: chosen, moved: false }
  const next = order.find((id) => id !== chosen && !full(id))
  return next === undefined ? { id: chosen, moved: false } : { id: next, moved: true }
}

// The label an account's limits are shown and kept under: the kind's label, then the account's. The default is the kind's label alone.
export function accountOwnerLabel(kindLabel: string, accountLabel: string | null): string {
  return accountLabel === null ? kindLabel : `${kindLabel} - ${accountLabel}`
}

export function fullWindow(reading: AccountReading | undefined, now: number): { name: "5h" | "7d"; resetsAt: number } | null {
  if (reading === undefined) return null
  const names = ["5h", "7d"] as const
  for (const [index, w] of reading.windows.entries()) {
    if (w !== null && w.percent >= 100 && w.resetsAt > now) return { name: names[index] ?? "5h", resetsAt: w.resetsAt }
  }
  return null
}

// The quiet line written once in an agent's chat when fallback started it on another account.
export function fallbackNote(to: string, from: string, window: { name: string; resetsAt: number }): string {
  const at = new Date(window.resetsAt)
  const time = `${String(at.getHours()).padStart(2, "0")}:${String(at.getMinutes()).padStart(2, "0")}`
  return `Started on ${to}. ${from} hit its ${window.name} limit (resets ${time}).`
}
