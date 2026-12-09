import { freshUnderGuard, type OneAtATime, type WithFreshSnapshot } from "./freshGuard.js"
import type { EngineSnapshot } from "./engine.js"

export interface SharedGuard {
  guard: OneAtATime
  withFreshSnapshot: WithFreshSnapshot
  // The same guard, held by a standup so a busy answer can say so.
  withStandupGuard: WithFreshSnapshot
}

// One guard for everything that creates, changes or types into the engine's agents.
export function createSharedGuard(poller: { tick(): Promise<EngineSnapshot | null> }): SharedGuard {
  let creating = false
  let huddling = false
  const guard: OneAtATime = {
    busy: () => creating,
    hold: () => {
      creating = true
    },
    release: () => {
      creating = false
    },
    reason: () => (huddling ? "standup" : null),
  }
  const withFreshSnapshot = freshUnderGuard(guard, poller)
  const withStandupGuard = freshUnderGuard(
    {
      ...guard,
      hold: () => {
        creating = true
        huddling = true
      },
      release: () => {
        creating = false
        huddling = false
      },
    },
    poller,
  )
  return { guard, withFreshSnapshot, withStandupGuard }
}
