// The agent a name belonged to: the same pane, tab and session.
export interface NamedAgent {
  paneId: string
  tabId: string
  sessionId: string | null
  name: string
}
type AgentKey = Omit<NamedAgent, "name">

export interface FormerNames {
  renamed(agent: NamedAgent, formerName: string): void
  // Whether a message stored under this name came from the agent now in the pane.
  wrote(agent: NamedAgent, name: string): boolean
  retain(live: readonly AgentKey[]): void
}

export const MAX_FORMER_PANES = 200
const MAX_NAMES_PER_PANE = 20
// A live agent can be missing from a single poll.
const GONE_AFTER_MS = 5 * 60_000

type Entry = { tabId: string; sessionId: string | null; names: string[]; missingSince: number | null }

// An unknown session never matches: a missed 👍 is the safe side.
function sameAgent(entry: Entry, agent: AgentKey): boolean {
  return entry.tabId === agent.tabId && entry.sessionId !== null && entry.sessionId === agent.sessionId
}

// Messages keep the name they were written under, so a rename here must not orphan them.
export function createFormerNames(now: () => number = Date.now): FormerNames {
  const entries = new Map<string, Entry>()

  return {
    renamed(agent, formerName) {
      if (agent.sessionId === null) return
      const entry = entries.get(agent.paneId)
      const kept = entry && sameAgent(entry, agent) ? entry.names : []
      entries.delete(agent.paneId)
      // Map order is insertion order, so re-adding makes this pane the newest.
      entries.set(agent.paneId, { tabId: agent.tabId, sessionId: agent.sessionId, names: [...kept, formerName].slice(-MAX_NAMES_PER_PANE), missingSince: null })
      for (const paneId of entries.keys()) {
        if (entries.size <= MAX_FORMER_PANES) break
        entries.delete(paneId)
      }
    },
    wrote(agent, name) {
      if (agent.name === name) return true
      const entry = entries.get(agent.paneId)
      return entry !== undefined && sameAgent(entry, agent) && entry.names.includes(name)
    },
    retain(live) {
      const byPane = new Map(live.map((agent) => [agent.paneId, agent]))
      for (const [paneId, entry] of entries) {
        const agent = byPane.get(paneId)
        if (agent) {
          if (sameAgent(entry, agent)) entry.missingSince = null
          else entries.delete(paneId)
          continue
        }
        entry.missingSince ??= now()
        if (now() - entry.missingSince > GONE_AFTER_MS) entries.delete(paneId)
      }
    },
  }
}
