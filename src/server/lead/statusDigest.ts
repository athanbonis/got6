// Lead desk: what `status` already showed, so the next call can skip unchanged lines. Agent-neutral.

// After this long without a status call the lead may have lost the earlier output (compaction), so everything shows again.
export const DIGEST_MEMORY_MS = 20 * 60_000
// The digest's size cap; "full" keeps the larger one.
export const MAX_DIGEST_TEXT = 6_000

export interface StatusMemory {
  at: number
  lines: Map<string, string>
}

export function newStatusMemory(): StatusMemory {
  return { at: 0, lines: new Map() }
}

export interface Digest {
  // True when this line was shown as it is now in an earlier call (and the call is not "full"). Records it either way.
  unchanged(key: string, line: string): boolean
  // Drops what is no longer there, so a returning agent shows again.
  finish(): void
}

export function startDigest(memory: StatusMemory, full: boolean, now: number): Digest {
  const stale = now - memory.at > DIGEST_MEMORY_MS
  const before = stale || full ? new Map<string, string>() : new Map(memory.lines)
  const seen = new Map<string, string>()
  return {
    unchanged(key, line) {
      seen.set(key, line)
      return before.get(key) === line
    },
    finish() {
      memory.lines = seen
      memory.at = now
    },
  }
}

export interface StatusMemories {
  // One memory per lead pane, started over when the lead's session changes (new or handed over): a new session never saw the old output.
  (paneId: string, sessionId: string | null): StatusMemory
  // A fresh memory for the session that follows `from` in this pane: the restart snapshot fills it, so that session's
  // first status call shows only changes since. Until its id is known, the pane's calls use it too.
  prime(paneId: string, from: string | null): StatusMemory
}

export function statusMemories(): StatusMemories {
  const kept = new Map<string, { sessionId: string | null; memory: StatusMemory }>()
  const primed = new Map<string, { from: string | null; memory: StatusMemory }>()
  const of = (paneId: string, sessionId: string | null): StatusMemory => {
    const next = primed.get(paneId)
    if (next !== undefined && sessionId !== next.from) {
      if (sessionId === null) return next.memory
      primed.delete(paneId)
      kept.set(paneId, { sessionId, memory: next.memory })
      return next.memory
    }
    const hit = kept.get(paneId)
    if (hit !== undefined && hit.sessionId === sessionId && sessionId !== null) return hit.memory
    const memory = newStatusMemory()
    kept.set(paneId, { sessionId, memory })
    return memory
  }
  const prime = (paneId: string, from: string | null): StatusMemory => {
    const memory = newStatusMemory()
    primed.set(paneId, { from, memory })
    return memory
  }
  return Object.assign(of, { prime })
}
