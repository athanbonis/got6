// The spaces a lead turn's tool calls touched, reads included, kept until the turn's reply is stored.
// Each reply takes (and clears) its pane's set, so it never leaks into the next turn.

export interface TurnSpaces {
  touch(paneId: string, workspaceId: string): void
  // In the order first touched; empties the pane's set.
  take(paneId: string): string[]
}

export function createTurnSpaces(): TurnSpaces {
  const sets = new Map<string, Set<string>>()
  return {
    touch: (paneId, workspaceId) => {
      const set = sets.get(paneId) ?? new Set<string>()
      set.add(workspaceId)
      sets.set(paneId, set)
    },
    take: (paneId) => {
      const set = sets.get(paneId)
      sets.delete(paneId)
      return set ? [...set] : []
    },
  }
}
