import type { AccountChoiceView } from "../../src/shared/accounts.js"

// The model picker's account row: the texts, from the server's view. Pure.

export const accountLabel = (view: AccountChoiceView, id: string): string => view.list.find((one) => one.id === id)?.label ?? "a removed account"

// The small line under a chip: default, the space's, or both.
export function accountChipNote(view: AccountChoiceView, id: string): string | null {
  const notes = [id === view.defaultId ? "default" : null, view.space?.accountId === id ? "space's" : null].filter((note) => note !== null)
  return notes.length === 0 ? null : notes.join(" · ")
}

// The line under the row: how the picked account relates to the space (the lead: to the default in Settings).
export function accountRelationText(view: AccountChoiceView, picked: string): string {
  if (view.space === undefined) return picked === view.defaultId ? "The lead follows the default account from Settings." : "The lead stays on this account, whatever the default in Settings."
  const space = accountLabel(view, view.space.accountId)
  return picked === view.space.accountId ? `Same as its space: ${view.space.name} uses ${space}.` : `${view.space.name} uses ${space}; this agent alone runs on ${accountLabel(view, picked)}.`
}

export const ACCOUNT_FRESH_NOTE = "Another account keeps its own history, so this starts a fresh session with a handover note."

// The confirm dialog's lines for an account switch.
export function accountConfirmText(name: string, lead: boolean, from: string, to: string): string[] {
  return [
    `${lead ? "The lead" : name} starts a fresh session on ${to}. It writes a handover note first, so it picks up where it left off.`,
    `Each login keeps its own history, so the ${from} session can't move over. It is kept there.`,
    `Same model and effort${lead ? "" : ", same folder and branch"}. Usage counts against ${to}'s plan.`,
  ]
}

// The sheet's line once the switch started.
export const accountMovedText = (from: string, to: string): string => `Moved to ${to}: a fresh session, started from the handover note. The ${from} session is kept.`
