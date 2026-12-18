import type { FastifyInstance } from "fastify"
import { connectionMatrix, type ConnectionsFacts, type Gh, type Matrix } from "../../shared/connections.js"
import type { ConnectionsStore } from "./connectionsStore.js"
import type { GhRunner } from "../core/gh.js"
import { GH_CHECK_TIMEOUT_MS, ghAuth } from "./setupChecks.js"

// Settings > Connections. Read only: gh's own sign-in state and what running agents reported. No timer; the page asks when it opens
// and on "Check again". Nothing here starts an agent or reads an agent's settings.
export async function ghState(gh: GhRunner | null): Promise<Gh> {
  if (gh === null) return "unknown"
  const auth = await ghAuth(gh, GH_CHECK_TIMEOUT_MS)
  if (auth === "missing") return "missing"
  if (auth === null) return "unknown"
  return auth ? "ok" : "signed_out"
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
