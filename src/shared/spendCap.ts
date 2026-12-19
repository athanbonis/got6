// The spend cap: a daily token cap that pauses an agent. Shared by the server and the deck card.

// How much a "Raise" gives, in tokens.
export const CAP_STEP = 100_000

export type CapKind = "agent" | "space"
export type CapChoice = "raise" | "once" | "stop"

export function isCapChoice(value: unknown): value is CapChoice {
  return value === "raise" || value === "once" || value === "stop"
}

// A paused agent waiting for the owner on the deck.
export interface SpendCapCard {
  id: string
  paneId: string
  // The agent's name.
  task: string
  // The cap it reached, in tokens.
  capTokens: number
  space: string | null
  // One line of where it paused.
  note: string | null
}
