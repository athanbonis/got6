import { mergeChecks, type RecordCheck } from "../../shared/recordCheck.js"

// The record checks a lead turn ran (the automatic lookup, search_record calls), kept until the turn's reply is stored.
// Each reply takes (and clears) its pane's checks, so they never leak into the next turn.

export interface TurnChecks {
  add(paneId: string, check: RecordCheck): void
  // The checks merged into one; null when none ran. Empties the pane's list.
  take(paneId: string): RecordCheck | null
}

export function createTurnChecks(): TurnChecks {
  const lists = new Map<string, RecordCheck[]>()
  return {
    add: (paneId, check) => {
      const list = lists.get(paneId) ?? []
      list.push(check)
      lists.set(paneId, list.slice(-20))
    },
    take: (paneId) => {
      const list = lists.get(paneId)
      lists.delete(paneId)
      return list ? mergeChecks(list) : null
    },
  }
}
