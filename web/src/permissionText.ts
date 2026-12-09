import type { PendingPermission } from "../../src/shared/types.js"
import { inputFromDescription, toolLabel } from "../../src/shared/toolLabel.js"

export type PermissionDecision = "allow" | "deny"

// The heading of an ask in plain words; the raw tool name and the call are shown whole below it.
export function permissionAskText(agentName: string, ask: Pick<PendingPermission, "toolName"> & { description?: string }): string {
  return `${agentName} wants to ${toolLabel(ask.toolName, inputFromDescription(ask.description ?? ""))}.`
}

// The scrollable details box: the raw tool name, then the whole call.
export function permissionDetails(ask: Pick<PendingPermission, "toolName" | "description">): string {
  return ask.description === "" ? ask.toolName : `${ask.toolName}\n\n${ask.description}`
}

// Shown on the card once answered, until the ask leaves on the next poll.
export function permissionAnsweredText(decision: PermissionDecision): string {
  return decision === "allow" ? "Allowed" : "Denied"
}

// The asks a chat lists under its messages. A chat with the decisions deck (Lead tab, Lead desk) lists none: the deck shows each one.
export function asksInChat<T>(asks: readonly T[], deckHere: boolean): readonly T[] {
  return deckHere ? [] : asks
}
