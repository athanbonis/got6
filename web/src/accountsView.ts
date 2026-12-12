import { isRecord } from "../../src/shared/guards.js"
import type { AccountUsage } from "../../src/shared/types.js"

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
  accounts: AccountItem[]
  kept: AccountItem[]
}

export interface AccountsList {
  enabled: boolean
  kinds: KindAccounts[]
}

const strings = (value: unknown): value is string[] => Array.isArray(value) && value.every((item) => typeof item === "string")

function isSignIn(value: unknown): value is SignIn {
  return isRecord(value) && typeof value.command === "string" && typeof value.folder === "string" && typeof value.line === "string" && (value.shell === "powershell" || value.shell === "posix") && typeof value.window === "boolean" && isRecord(value.env) && Object.values(value.env).every((v) => typeof v === "string")
}

function isItem(value: unknown): value is AccountItem {
  return isRecord(value) && typeof value.id === "string" && typeof value.label === "string" && typeof value.owner === "string" && strings(value.users) && (value.signIn === null || isSignIn(value.signIn)) && (value.folder === undefined || typeof value.folder === "string")
}

function isKind(value: unknown): value is KindAccounts {
  return isRecord(value) && typeof value.kind === "string" && typeof value.label === "string" && typeof value.fallback === "boolean" && Array.isArray(value.accounts) && value.accounts.every(isItem) && Array.isArray(value.kept) && value.kept.every(isItem)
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

export const DELETE_LOGIN_TEXT = "Delete the login data of this account? You will have to sign in again to use it. This cannot be undone."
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
      return "A sign-in window was just opened."
    case "started":
      return "This agent has already started, so it keeps its account."
    case "network":
      return "Could not reach Got6."
    default:
      return "Could not save. Try again."
  }
}
