import { createContext } from "react"

// Projects and groups are made and renamed through the lead: a menu sends one plain line to the lead's chat,
// and the lead asks for the rest there. Null where no lead chat can take it (tests, the first-run page).
export type AskLead = (text: string) => void

export const AskLeadContext = createContext<AskLead | null>(null)

// Sent on window once a line goes to the lead: the phone drawer shuts so the chat shows.
export const LEAD_ASK_EVENT = "got6-lead-ask"

export const NEW_PROJECT_ASK = "I want to start a new project."
export const NEW_GROUP_ASK = "I want to make a new group."

export function renameProjectAsk(label: string): string {
  return `I want to rename ${label}.`
}

export function moveToGroupAsk(label: string): string {
  return `I want to move ${label} to a group.`
}

export function renameGroupAsk(name: string): string {
  return `I want to rename the ${name} group.`
}

type LeadDialog = { kind: "create" } | { kind: "rename"; group: { name: string } } | { kind: "assign"; space: { label: string } } | { kind: string }

// The group dialogs the lead takes over: the line to send, or null for a dialog that stays (emoji, delete).
export function leadAskFor(dialog: LeadDialog): string | null {
  if (dialog.kind === "create") return NEW_GROUP_ASK
  if (dialog.kind === "rename" && "group" in dialog) return renameGroupAsk(dialog.group.name)
  if (dialog.kind === "assign" && "space" in dialog) return moveToGroupAsk(dialog.space.label)
  return null
}
