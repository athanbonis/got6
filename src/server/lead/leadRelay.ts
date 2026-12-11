// Lead desk: which of the lead's runs are routine relays (a nudge Got6 typed, not the owner's own message), so a cheaper
// model can take them when the owner turned that on. Agent-neutral; the model arguments come from adapters.ts.

// A mark no run took (the send failed) goes stale after this.
export const RELAY_MARK_MS = 60_000

export interface LeadRelay {
  // A nudge is being typed into this agent.
  mark(paneId: string): void
  // True once for the run that follows a mark.
  take(paneId: string): boolean
}

export function createLeadRelay(now: () => number): LeadRelay {
  const marks = new Map<string, number>()
  return {
    mark: (paneId) => void marks.set(paneId, now()),
    take: (paneId) => {
      const at = marks.get(paneId)
      marks.delete(paneId)
      return at !== undefined && now() - at <= RELAY_MARK_MS
    },
  }
}

// The one the running app shares: the wake marks it, the engine takes it at the lead's next run.
export const leadRelay: LeadRelay = createLeadRelay(Date.now)
