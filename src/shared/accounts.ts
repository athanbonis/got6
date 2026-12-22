// Multiple accounts (beta): the pure rules. Agent-neutral. The default account is implicit (null): the agent's usual login.

export interface Account {
  id: string
  label: string
  // An existing login folder the owner added by path (absolute). Absent: Got6's own folder under its data folder.
  // Got6 reads there only what plan usage and chat history need, read-only; it never writes or deletes there. Removing only forgets it.
  folder?: string
}

export const MAX_ACCOUNT_LABEL = 40
export const MAX_ACCOUNTS_PER_KIND = 8

// A space's choice of the usual login itself, whatever the default is. Not an account id (too short), so it never clashes.
export const USUAL_LOGIN = "usual"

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

// Agent choice (USUAL_LOGIN: the usual login), else the space's home account (USUAL_LOGIN too), else the kind's default, else the usual login (null).
// The lead ignores the space's choice but follows the default. usable says whether an id can still start new work (a removed one cannot).
export function resolveAccountId(pick: { agent: string | null; space: string | null; global?: string | null; lead?: boolean }, usable: (id: string) => boolean): string | null {
  if (pick.agent === USUAL_LOGIN) return null
  if (pick.agent !== null && usable(pick.agent)) return pick.agent
  if (pick.lead !== true && pick.space === USUAL_LOGIN) return null
  if (pick.lead !== true && pick.space !== null && usable(pick.space)) return pick.space
  if (pick.global != null && usable(pick.global)) return pick.global
  return null
}

// An account named in a plain ask: its label (any case), or its place in Settings order where 1 is the usual login
// ("2", "2nd", "second"). null id is the usual login; undefined when nothing matches.
const ORDINALS = ["first", "second", "third", "fourth", "fifth", "sixth", "seventh", "eighth", "ninth"]
export function findAccountByName(accounts: readonly { id: string; label: string }[], wanted: string): { id: string | null; label: string } | undefined {
  const key = wanted.replace(/\s+/g, " ").trim().toLowerCase()
  if (key === "") return undefined
  const byLabel = accounts.find((a) => a.label.toLowerCase() === key)
  if (byLabel) return { id: byLabel.id, label: byLabel.label }
  if (key === "usual login" || key === "usual" || key === "default login") return { id: null, label: "Usual login" }
  const digits = /^#?(\d{1,2})(st|nd|rd|th)?( account)?$/.exec(key)
  const word = /^([a-z]+)( account)?$/.exec(key)
  const place = digits ? Number(digits[1]) : word ? ORDINALS.indexOf(word[1]) + 1 : 0
  if (place === 1) return { id: null, label: "Usual login" }
  const account = place > 1 ? accounts[place - 2] : undefined
  return account ? { id: account.id, label: account.label } : undefined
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

export function fullWindows(reading: AccountReading | undefined, now: number): { name: "5h" | "7d"; resetsAt: number }[] {
  const names = ["5h", "7d"] as const
  return (reading?.windows ?? []).flatMap((w, index) => (w !== null && w.percent >= 100 && w.resetsAt > now ? [{ name: names[index] ?? "5h", resetsAt: w.resetsAt }] : []))
}

export function fullWindow(reading: AccountReading | undefined, now: number): { name: "5h" | "7d"; resetsAt: number } | null {
  return fullWindows(reading, now)[0] ?? null
}

// The quiet line written once in an agent's chat when fallback started it on another account.
export function fallbackNote(to: string, from: string, window: { name: string; resetsAt: number }): string {
  const at = new Date(window.resetsAt)
  const time = `${String(at.getHours()).padStart(2, "0")}:${String(at.getMinutes()).padStart(2, "0")}`
  return `Started on ${to}. ${from} hit its ${window.name} limit (resets ${time}).`
}

// The sign-in line the owner types in a terminal: the account's env, then the agent's command. PowerShell on Windows,
// sh-style elsewhere. Values are quoted for that shell; names that are not plain variable names are left out.
export type SignInShell = "powershell" | "posix"

export function signInShell(platform: string): SignInShell {
  return platform === "win32" ? "powershell" : "posix"
}

const ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/

// Double quotes when nothing in the value is special there, else single quotes (nothing is special inside).
function quoteFor(shell: SignInShell, value: string): string {
  if (shell === "powershell") return /[$`"\u201C\u201D\u201E]/.test(value) ? `'${value.replace(/['\u2018\u2019\u201A\u201B]/g, "$&$&")}'` : `"${value}"`
  return /[$`"\\!]/.test(value) ? `'${value.replace(/'/g, "'\\''")}'` : `"${value}"`
}

export function signInLine(signIn: { command: string; env: Readonly<Record<string, string>> }, shell: SignInShell): string {
  const env = Object.entries(signIn.env).filter(([name]) => ENV_NAME.test(name))
  if (shell === "powershell") return [...env.map(([name, value]) => `$env:${name}=${quoteFor(shell, value)}`), signIn.command].join("; ")
  return [...env.map(([name, value]) => `${name}=${quoteFor(shell, value)}`), signIn.command].join(" ")
}

// Who is signed in to one login folder, from the agent's own status command. Only these fields are kept: never the
// organization, never the raw output. plan: the plan's short name ("pro"); expiresAt: ms, null when not known.
// usage "unavailable": signed in, but plan usage cannot be read on this computer (macOS keeps the login in the Keychain).
export interface AccountStatus {
  loggedIn: boolean
  email: string | null
  plan: string | null
  expiresAt: number | null
  usage?: "unavailable"
}

// An existing login folder found in the home folder by its name (e.g. ".claude-smt"), not added yet.
export interface FoundFolder {
  name: string
  folder: string
  // The name to prefill, from the part after the prefix ("smt").
  label: string
}

// The model picker's account row for one agent (or the lead): its kind's accounts, the usual login first as USUAL_LOGIN.
// Ids here are USUAL_LOGIN or an account id, never null. Shown only with 2 or more.
export interface AccountChoiceView {
  list: { id: string; label: string }[]
  // The kind's default for new starts.
  defaultId: string
  // The account it runs on now (its started account; before its first run, the one it would start on).
  current: string
  // What it gets with no pick of its own: its space's account, else the default (the lead: the default).
  inherited: string
  // The agent's space and the account it uses; absent for the lead.
  space?: { name: string; accountId: string }
}

// The pick to save for a chosen account: none when it is what the agent would get anyway, so it keeps following its
// space (the lead: the default in Settings).
export function pickToSave(view: Pick<AccountChoiceView, "inherited">, chosen: string): string | null {
  return chosen === view.inherited ? null : chosen
}
