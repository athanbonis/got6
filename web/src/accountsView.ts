import { isRecord } from "../../src/shared/guards.js"
import type { AccountUsage } from "../../src/shared/types.js"
import type { AccountStatus, FoundFolder } from "../../src/shared/accounts.js"

// Multiple accounts (beta): the shapes the page reads and the short texts it shows. Pure, so they are tested.

export interface SignIn {
  command: string
  env: Record<string, string>
  folder: string
  // The whole line for this computer's shell (PowerShell on Windows), built by the server.
  line: string
  shell: "powershell" | "posix"
  // Got6 can open a terminal window with it.
  window: boolean
  // Got6 can run the agent's own login in the background, which opens the browser. Absent on an older server.
  browser?: boolean
}

export interface AccountItem {
  id: string
  label: string
  owner: string
  users: string[]
  signIn: SignIn | null
  // An existing folder the owner added by path: Got6 never deletes it, removing only forgets it.
  folder?: string
}

export interface KindAccounts {
  kind: string
  label: string
  fallback: boolean
  // The account new starts use when nothing else picks one; null or absent is the usual login.
  defaultId?: string | null
  // One short line for the add form (what a new account starts without).
  note?: string
  accounts: AccountItem[]
  kept: AccountItem[]
}

export interface AccountsList {
  enabled: boolean
  kinds: KindAccounts[]
}

const strings = (value: unknown): value is string[] => Array.isArray(value) && value.every((item) => typeof item === "string")

function isSignIn(value: unknown): value is SignIn {
  return isRecord(value) && typeof value.command === "string" && typeof value.folder === "string" && typeof value.line === "string" && (value.shell === "powershell" || value.shell === "posix") && typeof value.window === "boolean" && (value.browser === undefined || typeof value.browser === "boolean") && isRecord(value.env) && Object.values(value.env).every((v) => typeof v === "string")
}

function isItem(value: unknown): value is AccountItem {
  return isRecord(value) && typeof value.id === "string" && typeof value.label === "string" && typeof value.owner === "string" && strings(value.users) && (value.signIn === null || isSignIn(value.signIn)) && (value.folder === undefined || typeof value.folder === "string")
}

function isKind(value: unknown): value is KindAccounts {
  return isRecord(value) && typeof value.kind === "string" && typeof value.label === "string" && typeof value.fallback === "boolean" && (value.defaultId === undefined || value.defaultId === null || typeof value.defaultId === "string") && (value.note === undefined || typeof value.note === "string") && Array.isArray(value.accounts) && value.accounts.every(isItem) && Array.isArray(value.kept) && value.kept.every(isItem)
}

export function isAccountsList(value: unknown): value is AccountsList {
  return isRecord(value) && typeof value.enabled === "boolean" && Array.isArray(value.kinds) && value.kinds.every(isKind)
}

// The kinds a picker is worth showing for: two or more accounts to choose from.
export function pickableKinds(list: AccountsList | null): KindAccounts[] {
  return list?.enabled === true ? list.kinds.filter((kind) => kind.accounts.length > 0) : []
}

// Where to type the sign-in line, for the hint.
export function signInWhere(signIn: SignIn): string {
  return signIn.shell === "powershell" ? "Open PowerShell and run the line below" : "Open a terminal and run the line below"
}

export function removeConfirmText(label: string, agents: readonly string[], ownFolder = false): string {
  const names = agents.join(", ")
  if (ownFolder) return agents.length === 0 ? `Remove ${label}? Got6 only forgets it. Your folder is never deleted.` : `${names} ${agents.length === 1 ? "is" : "are"} still on ${label}. Remove it anyway? Got6 only forgets it. Your folder is never deleted.`
  return agents.length === 0 ? `Remove ${label}? Its login folder stays on disk.` : `${names} ${agents.length === 1 ? "is" : "are"} still on ${label} and can only resume while its login folder stays. Remove it anyway? The folder is kept.`
}

export const DELETE_LOGIN_TEXT = "Delete the login data of this account? You will have to sign in again to use it. The folder also holds its saved chats, so agents on it cannot resume. This cannot be undone."
export const FORGET_TEXT = "Forget this account? Got6 drops it from the list. Your folder and the login in it stay as they are."

// The account's limits, matched by owner label; null when none are known yet.
export function accountUsageFor(owner: string, accounts: readonly AccountUsage[]): AccountUsage | null {
  return accounts.find((account) => account.owner === owner) ?? null
}

// The short rings text for one account: "5h 40% · 7d 12%", or null when unknown.
export function ringsText(usage: AccountUsage | null): string | null {
  if (usage === null) return null
  const parts = [usage.fiveHour ? `5h ${usage.fiveHour.percent}%` : null, usage.sevenDay ? `7d ${usage.sevenDay.percent}%` : null].filter((part) => part !== null)
  return parts.length === 0 ? null : parts.join(" · ")
}

// The tag on an agent card; the default account has none.
export function withAccountTag(tag: string | null, account: string | undefined): string | null {
  if (account === undefined) return tag
  return tag === null ? account : `${tag} · ${account}`
}

export function accountErrorText(error: string): string {
  switch (error) {
    case "bad_label":
      return "Use a short name that no other account of this agent has."
    case "off":
      return "Multiple accounts is off. Turn it on in Settings."
    case "bad_folder":
      return "Use a full folder path, like C:\\Users\\you\\.claude-work or ~/.claude-work."
    case "no_folder":
      return "That folder does not exist. Make it first, or sign in once with it."
    case "default_folder":
      return "That is the default login folder, already listed as Default."
    case "folder_taken":
      return "Another account already uses that folder."
    case "no_terminal":
      return "Could not open a terminal here. Copy the line below and run it yourself."
    case "busy":
      return "A sign-in is already running. Wait for it to finish, then try again."
    case "no_browser":
      return "Browser sign-in is not available here. Sign in in a terminal instead."
    case "timeout":
      return "The sign-in took too long and was stopped. Try again, or sign in in a terminal."
    case "login_failed":
      return "The sign-in did not finish. Try again, or sign in in a terminal."
    case "started":
      return "This agent has already started, so it keeps its account."
    case "network":
      return "Could not reach Got6."
    default:
      return "Could not save. Try again."
  }
}

// Who is signed in, per kind: the default account and each added one (null: not known).
export interface KindStatuses {
  default: AccountStatus | null
  accounts: Record<string, AccountStatus | null>
}

const nullable = <T>(value: unknown, check: (v: unknown) => v is T): value is T | null => value === null || check(value)

export function isAccountStatus(value: unknown): value is AccountStatus {
  return (
    isRecord(value) &&
    typeof value.loggedIn === "boolean" &&
    nullable(value.email, (v): v is string => typeof v === "string") &&
    nullable(value.plan, (v): v is string => typeof v === "string") &&
    nullable(value.expiresAt, (v): v is number => typeof v === "number") &&
    (value.usage === undefined || value.usage === "unavailable")
  )
}

export function parseStatuses(value: unknown): Record<string, KindStatuses> {
  if (!isRecord(value) || !isRecord(value.kinds)) return {}
  const out: Record<string, KindStatuses> = {}
  for (const [kind, entry] of Object.entries(value.kinds)) {
    if (!isRecord(entry) || !isRecord(entry.accounts)) continue
    const one = (v: unknown): AccountStatus | null => (isAccountStatus(v) ? v : null)
    out[kind] = { default: one(entry.default), accounts: Object.fromEntries(Object.entries(entry.accounts).map(([id, v]) => [id, one(v)])) }
  }
  return out
}

export function isFoundFolder(value: unknown): value is FoundFolder {
  return isRecord(value) && typeof value.name === "string" && typeof value.folder === "string" && typeof value.label === "string"
}

// "pro" reads "Pro", "max_5x" reads "Max 5x".
export function planLabel(plan: string): string {
  return plan
    .split(/[_\s-]+/)
    .filter((word) => word !== "")
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(" ")
}

// "Signed in as x@y · Pro", "Not signed in", or null when not known.
export function statusText(status: AccountStatus | null | undefined): string | null {
  if (status === null || status === undefined) return null
  if (!status.loggedIn) return "Not signed in"
  const plan = status.plan === null ? "" : ` · ${planLabel(status.plan)}`
  return status.email === null ? `Signed in${plan}` : `Signed in as ${status.email}${plan}`
}

export const USAGE_UNAVAILABLE_TEXT = "Usage not available on this Mac yet"

// Shown instead of a signed-out usage line when the agent says it is signed in but usage cannot be read here.
export function usageNoteFor(status: AccountStatus | null | undefined): string | null {
  return status?.loggedIn === true && status.usage === "unavailable" ? USAGE_UNAVAILABLE_TEXT : null
}

// A gentle note when two or more accounts of a kind are signed in as the same email.
export function sameLoginNotes(rows: readonly { label: string; status: AccountStatus | null | undefined }[]): string[] {
  const byEmail = new Map<string, string[]>()
  for (const row of rows) {
    const email = row.status?.loggedIn === true ? row.status.email : null
    if (email === null || email === undefined) continue
    const key = email.toLowerCase()
    byEmail.set(key, [...(byEmail.get(key) ?? []), row.label])
  }
  return [...byEmail.entries()]
    .filter(([, labels]) => labels.length > 1)
    .map(([email, labels]) => `${labels.slice(0, -1).join(", ")} and ${labels[labels.length - 1]} are the same login (${email}), so they share one plan.`)
}

// The sign-in page link, only when it is an https link.
export function safeSignInLink(url: string | null | undefined): string | null {
  if (typeof url !== "string") return null
  try {
    return new URL(url).protocol === "https:" ? url : null
  } catch {
    return null
  }
}

// The found folder as the owner knows it: "~/.claude-smt".
export function foundFolderText(found: FoundFolder): string {
  return `~/${found.name}`
}

// The example in the folder field, named after the agent whose login it is.
export const folderExample = (kind: string): string => `Full path, e.g. ~/.${kind}-side`
