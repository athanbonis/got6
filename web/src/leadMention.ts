import { createContext } from "react"

// On Lead everything goes to the lead, so "@<lead> " in front of the owner's text says nothing: it is neither shown nor sent.

// The lead's name inside the Lead chat; null anywhere else, where mentions route.
export const LeadChatContext = createContext<string | null>(null)

// The current lead's name anywhere in the app; null while there is no lead.
export const LeadNameContext = createContext<string | null>(null)

function escaped(name: string): string {
  return name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
}

// The text without a leading "@<lead>" and the space after it ("@Got6-bot" is another name); anything else as is.
export function withoutLeadMention(text: string, leadName: string): string {
  if (leadName.trim() === "") return text
  const match = new RegExp(`^\\s*@${escaped(leadName)}(?:\\s+|$)`, "i").exec(text)
  return match ? text.slice(match[0].length) : text
}
