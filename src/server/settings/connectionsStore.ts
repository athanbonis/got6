import type { Found } from "../../shared/connections.js"
import type { ConnectorReport } from "../engine/headless.js"

// What the latest run of each agent kind reported about its connectors, as sources only (never server names). Kept in memory,
// never sent anywhere.
export interface ConnectionsStore {
  set(kind: string, viaProvider: boolean, report: ConnectorReport): void
  // The latest report for this kind and way of running; null before any.
  get(kind: string, viaProvider: boolean): readonly Found[] | null
  // Whether the lead's latest run started trimmed (without the owner's own connectors); null before any lead run.
  setLeadTrimmed(trimmed: boolean): void
  leadTrimmed(): boolean | null
}

export function createConnectionsStore(): ConnectionsStore {
  const latest = new Map<string, readonly Found[]>()
  let lead: boolean | null = null
  const key = (kind: string, viaProvider: boolean): string => `${kind}\n${viaProvider ? "provider" : "plain"}`
  return {
    set: (kind, viaProvider, report) => void latest.set(key(kind, viaProvider), viaProvider ? report.own : report.all),
    get: (kind, viaProvider) => latest.get(key(kind, viaProvider)) ?? null,
    setLeadTrimmed: (trimmed) => {
      lead = trimmed
    },
    leadTrimmed: () => lead,
  }
}
