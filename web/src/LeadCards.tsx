import type { Agent, Message } from "../../src/shared/types.js"

// What the Lead page's cards share. The cards themselves (Decisions and Permissions) are in the deck, DecisionDeck.tsx.

// Where "Open conversation" goes: the space, at the message nearest the card.
export interface ConversationTarget {
  workspaceId: string | null
  paneId: string | null
  at: number
  sourceId?: string
}

export interface CardContext {
  leadName: string
  engineUp: boolean
  now: number
  agents: readonly Agent[]
  messages: readonly Message[]
  onChanged: () => void
  onOpenConversation: (target: ConversationTarget) => void
  // "Other…": the message box, with "About <card>: " in front.
  onOther: (title: string) => void
}
