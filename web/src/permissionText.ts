import type { PendingPermission } from "../../src/shared/types.js"
import { inputFromDescription, toolLabel } from "../../src/shared/toolLabel.js"

export type PermissionDecision = "allow" | "deny" | "always"

// The heading of an ask in plain words; the raw tool name and the call are shown whole below it.
export function permissionAskText(agentName: string, ask: Pick<PendingPermission, "toolName"> & { description?: string }): string {
  return `${agentName} wants to ${toolLabel(ask.toolName, inputFromDescription(ask.description ?? ""))}.`
}

// Under the heading when the agent's own Auto check blocked the call: who, why, and that Allow is for this call only.
export function permissionBlockedText(ask: Pick<PendingPermission, "blocked">): string | null {
  if (ask.blocked === undefined) return null
  const reason = ask.blocked.reason.trim().replace(/[.\s]+$/, "")
  return `${ask.blocked.by}'s Auto check blocked this${reason === "" ? "" : `: ${reason}`}. Allow lets this one call run.`
}

// The scrollable details box: the raw tool name, then the whole call.
export function permissionDetails(ask: Pick<PendingPermission, "toolName" | "description">): string {
  return ask.description === "" ? ask.toolName : `${ask.toolName}\n\n${ask.description}`
}

// Shown on the card once answered, until the ask leaves on the next poll.
export function permissionAnsweredText(decision: PermissionDecision): string {
  return decision === "allow" ? "Allowed" : decision === "always" ? "Allowed, and saved for this project" : "Denied"
}

// The asks a chat lists under its messages. A chat with the decisions deck (Lead tab, Lead desk) lists none: the deck shows each one.
export function asksInChat<T>(asks: readonly T[], deckHere: boolean): readonly T[] {
  return deckHere ? [] : asks
}
