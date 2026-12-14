import type { Found } from "../../shared/connections.js"
import type { ConnectorReport } from "../engine/headless.js"

// What each agent's latest run reported about its connectors, as sources only (never server names). Kept per agent, so
// one run started without connectors (an untrusted space, a lead with its connectors off) never hides what another
// agent has. In memory, never sent anywhere.
export interface ConnectionsStore {
  set(paneId: string, kind: string, viaProvider: boolean, report: ConnectorReport): void
  // What some agent of this kind has, run this way: each source at its best state over the agents; null before any reports.
  get(kind: string, viaProvider: boolean): readonly Found[] | null
  // One agent's latest report; null before any.
  of(paneId: string): readonly Found[] | null
  // The lead's latest run started with its connectors off (Settings); null before any lead run.
  setLeadOff(off: boolean): void
  leadOff(): boolean | null
}

// Several reports for one source: connected beats connecting, which beats needs sign-in.
const RANK: Readonly<Record<Found["state"], number>> = { needs_auth: 0, connecting: 1, connected: 2 }

export function bestOf(reports: readonly (readonly Found[])[]): Found[] {
  const best = new Map<Found["source"], Found["state"]>()
  for (const report of reports) {
    for (const found of report) {
      const before = best.get(found.source)
      if (before === undefined || RANK[found.state] > RANK[before]) best.set(found.source, found.state)
    }
  }
  return [...best].map(([source, state]) => ({ source, state }))
}

export function createConnectionsStore(): ConnectionsStore {
  const byPane = new Map<string, { kind: string; viaProvider: boolean; found: readonly Found[] }>()
  let lead: boolean | null = null
  return {
    set: (paneId, kind, viaProvider, report) => void byPane.set(paneId, { kind, viaProvider, found: viaProvider ? report.own : report.all }),
    get: (kind, viaProvider) => {
      const reports = [...byPane.values()].filter((entry) => entry.kind === kind && entry.viaProvider === viaProvider).map((entry) => entry.found)
      return reports.length === 0 ? null : bestOf(reports)
    },
    of: (paneId) => byPane.get(paneId)?.found ?? null,
    setLeadOff: (off) => {
      lead = off
    },
    leadOff: () => lead,
  }
}
