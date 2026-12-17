// The lead's status at restart after the owner's "New session": built when its first message goes, so it is current.
// The handover path sends its own snapshot and never uses this.

interface PaneRef {
  paneId: string
  sessionId: string | null
}

export interface FreshStatus {
  // The owner started a new session; agent is as before it (its old session id).
  started(agent: PaneRef): void
  // A handover or another start took over; nothing is owed.
  cancel(paneId: string): void
  // The status text for the first message, once; null when none is owed or it can't be built.
  take(agent: PaneRef): Promise<string | null>
  // The engine refused the message: owed again.
  giveBack(agent: PaneRef): void
}

// statusOf(paneId, from) builds the text and makes it the baseline of the first session that isn't from.
export function createFreshStatus(statusOf: (paneId: string, from: string | null) => Promise<string | null>): FreshStatus {
  const owed = new Map<string, string | null>()
  const taken = new Map<string, string | null>()
  return {
    started: (agent) => {
      owed.set(agent.paneId, agent.sessionId)
    },
    cancel: (paneId) => {
      owed.delete(paneId)
      taken.delete(paneId)
    },
    take: async (agent) => {
      if (!owed.has(agent.paneId)) return null
      const from = owed.get(agent.paneId) ?? null
      owed.delete(agent.paneId)
      taken.set(agent.paneId, from)
      return statusOf(agent.paneId, from).catch(() => null)
    },
    giveBack: (agent) => {
      if (!taken.has(agent.paneId)) return
      owed.set(agent.paneId, taken.get(agent.paneId) ?? null)
      taken.delete(agent.paneId)
    },
  }
}
