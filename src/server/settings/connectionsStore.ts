import type { Found } from "../../shared/connections.js"

// What the latest run of each agent kind reported about its connectors, as sources only (never server names). Kept in memory,
// never sent anywhere.
export interface ConnectorReport {
  // Every matched server.
  all: readonly Found[]
  // What counts for a run through a provider (the agent's own rule decides; the adapter's stream reader builds it).
  own: readonly Found[]
}

export interface ConnectionsStore {
  set(kind: string, viaProvider: boolean, report: ConnectorReport): void
  // The latest report for this kind and way of running; null before any.
  get(kind: string, viaProvider: boolean): readonly Found[] | null
}

export function createConnectionsStore(): ConnectionsStore {
  const latest = new Map<string, readonly Found[]>()
  const key = (kind: string, viaProvider: boolean): string => `${kind}\n${viaProvider ? "provider" : "plain"}`
  return {
    set: (kind, viaProvider, report) => void latest.set(key(kind, viaProvider), viaProvider ? report.own : report.all),
    get: (kind, viaProvider) => latest.get(key(kind, viaProvider)) ?? null,
  }
}
