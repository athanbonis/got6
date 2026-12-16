import type { EngineEvents } from "../engine/engineEvents.js"
import { isQuietText } from "../../shared/quietReply.js"

// The lead's live update: the short text it wrote before its latest tool call in the running turn, shown lightly in
// its chat. In memory only, the latest one only, gone when the turn ends. Never a message: no chime, unread or Talk.

export const MAX_LIVE_UPDATE = 300

// One line, cut to the cap.
export function shortUpdate(text: string): string {
  const line = text.replace(/\s+/g, " ").trim()
  return line.length <= MAX_LIVE_UPDATE ? line : `${line.slice(0, MAX_LIVE_UPDATE - 1).trimEnd()}…`
}

export interface LeadUpdates {
  // The lead's update now; null for any other pane, or when there is none.
  of(paneId: string): string | null
  stop(): void
}

export function trackLeadUpdates(events: Pick<EngineEvents, "subscribe">, leadPane: () => string | null): LeadUpdates {
  const latest = new Map<string, string>()
  const stop = events.subscribe((event) => {
    if (event.kind !== "update") return
    const text = event.text === null ? "" : shortUpdate(event.text)
    if (text === "" || isQuietText(text) || event.paneId !== leadPane()) latest.delete(event.paneId)
    else latest.set(event.paneId, text)
  })
  return { of: (paneId) => (paneId === leadPane() ? (latest.get(paneId) ?? null) : null), stop }
}
