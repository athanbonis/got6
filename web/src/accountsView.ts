import { isRecord } from "../../src/shared/guards.js"
import type { AccountUsage } from "../../src/shared/types.js"

// Multiple accounts (beta): the shapes the page reads and the short texts it shows. Pure, so they are tested.

export interface SignIn {
  command: string
  env: Record<string, string>
  folder: string
}

export interface AccountItem {
  id: string
  label: string
  owner: string
  users: string[]
  signIn: SignIn | null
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
  return isRecord(value) && typeof value.command === "string" && typeof value.folder === "string" && isRecord(value.env) && Object.values(value.env).every((v) => typeof v === "string")
}

function isItem(value: unknown): value is AccountItem {
  return isRecord(value) && typeof value.id === "string" && typeof value.label === "string" && typeof value.owner === "string" && strings(value.users) && (value.signIn === null || isSignIn(value.signIn))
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

// What the owner types in a terminal to sign in into the account's own folder (the folder is quoted). Got6 never handles the login.
export function signInCommand(signIn: SignIn): string {
  const set = Object.entries(signIn.env).map(([name, value]) => `${name}="${value}"`)
  return [...set, signIn.command].join(" ")
}

export function removeConfirmText(label: string, agents: readonly string[]): string {
  const names = agents.join(", ")
  return agents.length === 0 ? `Remove ${label}? Its login folder stays on disk.` : `${names} ${agents.length === 1 ? "is" : "are"} still on ${label} and can only resume while its login folder stays. Remove it anyway? The folder is kept.`
}

export const DELETE_LOGIN_TEXT = "Delete the login data of this account? You will have to sign in again to use it. This cannot be undone."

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
    case "started":
      return "This agent has already started, so it keeps its account."
    case "network":
      return "Could not reach Got6."
    default:
      return "Could not save. Try again."
  }
}
