import { createContext } from "react"
import type { PresenceView } from "../../src/shared/presence.js"

// Other pages in use, from /api/state: what any part of the page may show without props.
export const PresenceContext = createContext<PresenceView | null>(null)

// At most one "typing" call this often while typing.
export const TYPING_EVERY_MS = 2000

// "Typing on Laptop" when another page types to one of these agents; null when none does.
export function typingLine(presence: PresenceView | null, paneIds: readonly string[]): string | null {
  const devices = [...new Set((presence?.typing ?? []).filter((one) => paneIds.includes(one.paneId)).map((one) => one.device))]
  return devices.length === 0 ? null : `Typing on ${devices.join(" and ")}`
}

// "2 devices" in the top bar while more than one device has the app open.
export function devicesPill(presence: PresenceView | null): string | null {
  const count = presence?.devices.length ?? 0
  return count > 1 ? `${count} devices` : null
}

export function talkElsewhereText(device: string): string {
  return `Talk is on, on ${device}`
}

// Talk moved to another page after this one took it (n is newer than its own): this page's Talk ends.
export function talkMovedAway(talk: PresenceView["talk"] | undefined, mine: number | null): boolean {
  return mine !== null && talk != null && !talk.mine && talk.n > mine
}

export interface TypingReporter {
  // Text in the box for this agent.
  typed(paneId: string): void
  // The box was emptied, sent or left: one "stopped" call, only if "typing" was said.
  stopped(): void
}

export function createTypingReporter(send: (paneId: string | null) => void, now: () => number): TypingReporter {
  let said: string | null = null
  let at = -Infinity
  return {
    typed(paneId) {
      if (paneId === said && now() - at < TYPING_EVERY_MS) return
      said = paneId
      at = now()
      send(paneId)
    },
    stopped() {
      if (said === null) return
      said = null
      at = -Infinity
      send(null)
    },
  }
}
