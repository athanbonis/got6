import { findAccountByName } from "../../shared/accounts.js"

// Multiple accounts for the lead: what status shows, and the account a plain ask names ("the 2nd account", "Work").
// The lead may set a space's home account; never the default, never adding, removing or signing in. Agent-neutral.

export interface LeadAccountKind {
  kind: string
  // The kind's label ("Claude").
  label: string
  // null: the usual login is the default.
  defaultId: string | null
  accounts: readonly { id: string; label: string }[]
}

// "Accounts · Claude: 1 Usual login (default), 2 Work, 3 Side". "" when no kind has added accounts.
export function accountsLine(kinds: readonly LeadAccountKind[]): string {
  const parts = kinds
    .filter((k) => k.accounts.length > 0)
    .map((k) => {
      const mark = (id: string | null): string => (id === k.defaultId ? " (default)" : "")
      const names = [`1 Usual login${mark(null)}`, ...k.accounts.map((a, index) => `${index + 2} ${a.label}${mark(a.id)}`)]
      return `${k.label}: ${names.join(", ")}`
    })
  return parts.length === 0 ? "" : `Accounts · ${parts.join(" · ")}. A space's account is set with create_space or set_space_about (account); the default is the owner's, in Settings.`
}

// " · account: Work" for a space with its own; kinds named when there are several.
export function spaceAccountText(kinds: readonly LeadAccountKind[], choice: (kind: string) => string | null): string {
  const withAccounts = kinds.filter((k) => k.accounts.length > 0)
  const parts = withAccounts.flatMap((k) => {
    const id = choice(k.kind)
    const label = id === null ? undefined : k.accounts.find((a) => a.id === id)?.label
    return label === undefined ? [] : [withAccounts.length > 1 ? `${k.label} ${label}` : label]
  })
  return parts.length === 0 ? "" : ` · account: ${parts.join(", ")}`
}

export type AccountPick = { ok: true; kind: string; kindLabel: string; id: string | null; label: string } | { ok: false; error: string }

// The account a lead call names. accountArg: a name or place ("2nd"); "default" follows the owner's default.
// kindArg narrows it to one agent kind ("Claude"); needed only when several kinds have accounts and the name fits more than one.
export function pickLeadAccount(kinds: readonly LeadAccountKind[], accountArg: unknown, kindArg: unknown): AccountPick {
  const withAccounts = kinds.filter((k) => k.accounts.length > 0)
  if (withAccounts.length === 0) return { ok: false, error: "No added accounts (or multiple accounts is off); the owner adds them in Settings > Accounts." }
  if (typeof accountArg !== "string" || accountArg.trim() === "" || accountArg.length > 80) return { ok: false, error: "account: an account's name from status, or its place (\"2nd\")." }
  const wantedKind = typeof kindArg === "string" && kindArg.trim() !== "" ? kindArg.trim().toLowerCase() : null
  const pool = wantedKind === null ? withAccounts : withAccounts.filter((k) => k.kind === wantedKind || k.label.toLowerCase() === wantedKind)
  if (pool.length === 0) return { ok: false, error: `account_kind: one of ${withAccounts.map((k) => k.label).join(", ")}.` }
  const key = accountArg.trim().toLowerCase()
  const hits = pool.flatMap((k) => {
    if (key === "default") return [{ k, id: null, label: "the default" }]
    const found = findAccountByName(k.accounts, accountArg)
    return found === undefined ? [] : [{ k, id: found.id, label: found.label }]
  })
  if (hits.length === 0) return { ok: false, error: `No account "${accountArg.trim()}". Call status for the names.` }
  if (hits.length > 1) return { ok: false, error: `"${accountArg.trim()}" fits ${hits.map((h) => h.k.label).join(" and ")}: give account_kind.` }
  const hit = hits[0]
  // A space follows the default unless it has an added account of its own; the usual login fits only while it is the default.
  if (key !== "default" && hit.id === null && hit.k.defaultId !== null) return { ok: false, error: "A space can't pick the usual login while another account is the default; ask the owner to change the default in Settings." }
  return { ok: true, kind: hit.k.kind, kindLabel: hit.k.label, id: hit.id, label: hit.label }
}
