import type { EngineEvents } from "./engineEvents.js"
import type { Store } from "../messages/store.js"

// Links the ids an engine reports as taken in to the stored prompts, so the chat can say "Read" for real. In memory
// only: a message still waiting when Got6 stops was in a run that stopped with it.
export interface Pickups {
  link(pickupId: string, messageId: string): void
  taken(pickupIds: readonly string[]): void
}

// Ids kept each way; the oldest go first.
export const MAX_PICKUPS = 500

function trim(ids: Map<string, string> | Set<string>): void {
  for (const oldest of ids.keys()) {
    if (ids.size <= MAX_PICKUPS) return
    ids.delete(oldest)
  }
}

export function createPickups(markTaken: (messageId: string) => void): Pickups {
  const waiting = new Map<string, string>()
  // Taken in before its prompt was stored: an idle agent takes a message at once.
  const early = new Set<string>()
  return {
    link(pickupId, messageId) {
      if (early.delete(pickupId)) return markTaken(messageId)
      waiting.set(pickupId, messageId)
      trim(waiting)
    },
    taken(pickupIds) {
      for (const id of pickupIds) {
        const messageId = waiting.get(id)
        if (messageId === undefined) early.add(id)
        else markTaken(messageId)
        waiting.delete(id)
      }
      trim(early)
    },
  }
}

// Follows an engine's taken events into the store. Returns unsubscribe.
export function followPickups(events: Pick<EngineEvents, "subscribe">, pickups: Pickups): () => void {
  return events.subscribe((event) => {
    if (event.kind === "taken") pickups.taken(event.ids)
  })
}

// A mark that cannot be saved leaves the message at "Sent", which is still true.
export function storePickups(store: Pick<Store, "markTaken">): Pickups {
  return createPickups((messageId) => void store.markTaken(messageId).catch(() => undefined))
}
