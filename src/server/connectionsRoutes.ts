import type { FastifyInstance } from "fastify"
import { connectionMatrix, type ConnectionsFacts, type Gh, type Matrix } from "../shared/connections.js"
import type { ConnectionsStore } from "./connectionsStore.js"
import type { GhResult, GhRunner } from "./gh.js"
import { GH_CHECK_TIMEOUT_MS, withTimeout } from "./settings/setupChecks.js"

// Settings > Connections. Read only: gh's own sign-in state and what running agents reported. No timer; the page asks when it opens
// and on "Check again". Nothing here starts an agent or reads an agent's settings.
export async function ghState(gh: GhRunner | null): Promise<Gh> {
  if (gh === null) return "unknown"
  const answer = await withTimeout<GhResult | null | "late">(gh(["auth", "status"]).catch(() => null), GH_CHECK_TIMEOUT_MS, "late")
  if (answer === "late" || answer === null) return "unknown"
  if (answer.missing) return "missing"
  return answer.code === 0 ? "ok" : "signed_out"
}

export interface ConnectionAdapter {
  kind: string
  facts: ConnectionsFacts
  // Its run can go through an API provider.
  canProvider: boolean
}

export function registerConnectionsRoutes(app: FastifyInstance, deps: { store: ConnectionsStore; gh: GhRunner | null; adapters: () => readonly ConnectionAdapter[] }): void {
  app.get("/api/connections", async (): Promise<{ matrix: Matrix }> => {
    const gh = await ghState(deps.gh)
    const entries = deps.adapters().map((adapter) => ({ id: adapter.kind, facts: adapter.facts, canProvider: adapter.canProvider, found: deps.store.get(adapter.kind, false), providerFound: deps.store.get(adapter.kind, true) }))
    return { matrix: connectionMatrix(gh, entries) }
  })
}
