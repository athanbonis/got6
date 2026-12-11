import type { AgentStatus } from "../../shared/types.js"
import type { Engine, EngineSnapshot } from "./engine.js"
import { createReadGrace } from "../core/readGrace.js"
import { messageSource, type Store } from "../messages/store.js"

export interface Poller {
  tick(): Promise<EngineSnapshot | null>
  current(): EngineSnapshot | null
  // For the UI only: the last good snapshot through a short run of failed reads. Never decide to type from it.
  shown(): EngineSnapshot | null
  // Runs after every successful tick, in order; a failing listener does not fail the tick.
  onTick(listener: (snapshot: EngineSnapshot) => Promise<void>): void
}

// About 6 s at the 2 s poll.
const FAILED_READS_BEFORE_DOWN = 3

export function createPoller(engine: Engine, store: Store): Poller {
  let snapshot: EngineSnapshot | null = null
  const grace = createReadGrace<EngineSnapshot>(FAILED_READS_BEFORE_DOWN)
  let shown: EngineSnapshot | null = null
  // Kept across engine outages so a blip does not re-announce an old block.
  const lastStatus = new Map<string, AgentStatus>()
  const listeners: ((snapshot: EngineSnapshot) => Promise<void>)[] = []

  return {
    async tick() {
      const taken = await engine.snapshot()
      snapshot = taken
      shown = grace.record(taken)
      if (!taken) return null
      for (const agent of taken.agents) {
        const previous = lastStatus.get(agent.paneId)
        lastStatus.set(agent.paneId, agent.status)
        const becameBlocked = previous !== undefined && previous !== "blocked" && agent.status === "blocked"
        if (becameBlocked && store.isManaged(agent.paneId)) {
          await store.add({ kind: "blocked", ...messageSource(agent) })
        }
      }
      for (const listener of listeners) await listener(taken).catch(() => undefined)
      return taken
    },
    current: () => snapshot,
    shown: () => shown,
    onTick(listener) {
      listeners.push(listener)
    },
  }
}
