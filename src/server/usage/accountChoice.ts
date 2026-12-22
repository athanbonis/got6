import { resolveAccountId, USUAL_LOGIN, type AccountChoiceView } from "../../shared/accounts.js"
import type { AgentKey, AccountsStore } from "./accountsStore.js"

// The model picker's account row, from the accounts store. Agent-neutral (a kind is a name here).

export const USUAL_LOGIN_LABEL = "Usual login"

type Reads = Pick<AccountsStore, "kind" | "hasStarted" | "startedAccount" | "spaceChoice" | "pickOf">

export interface AccountChoiceInput {
  kind: string
  agent: AgentKey
  space: { id: string; label: string }
  lead: boolean
}

// null: the setting is off or the kind has no added account (only the usual login), so the row is not shown.
export function accountChoiceView(input: AccountChoiceInput, store: Reads): AccountChoiceView | null {
  const k = store.kind(input.kind)
  if (k.accounts.length === 0) return null
  const live = (id: string): boolean => k.accounts.some((a) => a.id === id)
  const shown = (id: string | null): string => id ?? USUAL_LOGIN
  const spaceId = input.lead ? null : store.spaceChoice(input.space, input.kind)
  const inherited = resolveAccountId({ agent: null, space: spaceId, global: k.defaultId, lead: input.lead }, live)
  const wanted = resolveAccountId({ agent: store.pickOf(input.agent, input.kind), space: spaceId, global: k.defaultId, lead: input.lead }, live)
  const current = store.hasStarted(input.agent, input.kind) ? (store.startedAccount(input.agent, input.kind)?.id ?? null) : wanted
  const defaultId = k.defaultId !== null && live(k.defaultId) ? k.defaultId : null
  // The space's account as the row names it: its own choice when live (or the usual login), else what the space falls back to.
  const spaceAccount = input.lead ? null : shown(resolveAccountId({ agent: null, space: spaceId, global: k.defaultId }, live))
  return {
    list: [{ id: USUAL_LOGIN, label: USUAL_LOGIN_LABEL }, ...k.accounts.map((a) => ({ id: a.id, label: a.label }))],
    defaultId: shown(defaultId),
    current: shown(current),
    inherited: shown(inherited),
    ...(spaceAccount === null ? {} : { space: { name: input.space.label, accountId: spaceAccount } }),
  }
}

// The label of an id from the view: the account's, else "a removed account".
export function accountChoiceLabel(view: AccountChoiceView, id: string): string {
  return view.list.find((one) => one.id === id)?.label ?? "a removed account"
}
