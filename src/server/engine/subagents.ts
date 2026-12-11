import type { AgentHelper } from "../../shared/types.js"

export interface SubagentTracker {
  started(paneId: string, sessionId: string | null, agentId: string, agentType: string, now: number, extra?: HelperExtra): void
  stopped(paneId: string, agentId: string): void
  // Any sign of life from the pane's run: its helpers count as fresh.
  touch(paneId: string, now: number): void
  running(paneId: string, sessionId: string | null, now: number): string[]
  // The same helpers, in the same order, with their task and model when known.
  details(paneId: string, sessionId: string | null, now: number): AgentHelper[]
  // Background shell jobs the agent started itself and waits on; not helpers.
  shells(paneId: string, sessionId: string | null, now: number): number
}

// The type a background shell job is tracked under; running and details leave it out.
export const SHELL_HELPER_TYPE = "background-shell"

// Neutral extras a helper may carry: what it does (short) and the model its call chose.
export interface HelperExtra {
  task?: string
  model?: string
  type?: string
}

type Entry = { sessionId: string | null; agentType: string; at: number; task?: string; model?: string; type?: string }

// A safety net for a stop that never arrived: a helper with no sign of life for this long is dropped.
export const MAX_IDLE_MS = 15 * 60 * 1000
const MAX_PER_PANE = 50

export function createSubagentTracker(): SubagentTracker {
  const byPane = new Map<string, Map<string, Entry>>()

  const prune = (paneId: string, entries: Map<string, Entry>, now: number): void => {
    for (const [agentId, entry] of entries) {
      if (now - entry.at > MAX_IDLE_MS) entries.delete(agentId)
    }
    if (entries.size === 0) byPane.delete(paneId)
  }

  return {
    started(paneId, sessionId, agentId, agentType, now, extra) {
      if (!agentType) return
      for (const [pane, entries] of byPane) prune(pane, entries, now)
      const entries = byPane.get(paneId) ?? new Map<string, Entry>()
      byPane.set(paneId, entries)
      // A resume keeps its place in the list but counts as fresh activity.
      entries.set(agentId, { sessionId, agentType, at: now, ...(extra?.task ? { task: extra.task } : {}), ...(extra?.model ? { model: extra.model } : {}), ...(extra?.type ? { type: extra.type } : {}) })
      for (const oldest of entries.keys()) {
        if (entries.size <= MAX_PER_PANE) break
        entries.delete(oldest)
      }
    },
    stopped(paneId, agentId) {
      const entries = byPane.get(paneId)
      if (!entries) return
      entries.delete(agentId)
      if (entries.size === 0) byPane.delete(paneId)
    },
    touch(paneId, now) {
      const entries = byPane.get(paneId)
      if (!entries) return
      prune(paneId, entries, now)
      for (const entry of entries.values()) entry.at = now
    },
    running(paneId, sessionId, now) {
      const entries = byPane.get(paneId)
      if (!entries) return []
      prune(paneId, entries, now)
      const types: string[] = []
      for (const entry of entries.values()) {
        if (sessionId !== null && entry.sessionId !== null && entry.sessionId !== sessionId) continue
        if (entry.type === SHELL_HELPER_TYPE) continue
        types.push(entry.agentType)
      }
      return types
    },
    shells(paneId, sessionId, now) {
      const entries = byPane.get(paneId)
      if (!entries) return 0
      prune(paneId, entries, now)
      let count = 0
      for (const entry of entries.values()) {
        if (sessionId !== null && entry.sessionId !== null && entry.sessionId !== sessionId) continue
        if (entry.type === SHELL_HELPER_TYPE) count += 1
      }
      return count
    },
    details(paneId, sessionId, now) {
      const entries = byPane.get(paneId)
      if (!entries) return []
      prune(paneId, entries, now)
      const list: AgentHelper[] = []
      for (const [id, entry] of entries) {
        if (sessionId !== null && entry.sessionId !== null && entry.sessionId !== sessionId) continue
        if (entry.type === SHELL_HELPER_TYPE) continue
        list.push({ id, ...(entry.type ? { type: entry.type } : {}), ...(entry.task ? { task: entry.task } : {}), ...(entry.model ? { model: entry.model } : {}) })
      }
      return list
    },
  }
}
