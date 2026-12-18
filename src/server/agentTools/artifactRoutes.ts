import type { FastifyInstance, FastifyRequest } from "fastify"
import { cardState, type ArtifactCard } from "../../shared/artifactView.js"
import { isArtifactId, type ArtifactStore } from "./artifactStore.js"

// GET /api/artifacts/<id>: the stored artifact, and for a decision the state of its card. Behind the session gate like every /api route.
// A Lead-only phone gets the lead's own artifacts only; anything else, a missing id too, is 403 there, so it learns nothing.

export interface ArtifactRouteDeps {
  store: ArtifactStore
  // The card on the Lead desk, when there is a desk.
  cardOf: (id: string) => { answer: { option: number | null } | null; closed?: unknown } | undefined
  // A device request held to the Lead (phone/deviceGate.ts leadOnly). Not given without phone access.
  leadOnly?: (request: FastifyRequest) => boolean
}

export function registerArtifactRoutes(app: FastifyInstance, deps: ArtifactRouteDeps): void {
  app.get("/api/artifacts/:id", async (request, reply) => {
    const id = typeof request.params === "object" && request.params !== null && "id" in request.params ? String(request.params.id) : ""
    const stored = isArtifactId(id) ? await deps.store.get(id) : null
    if (deps.leadOnly?.(request) === true && stored?.lead !== true) return reply.code(403).send({ error: "forbidden" })
    if (stored === null) return reply.code(404).send({ error: "not_found" })
    const card: ArtifactCard | null = stored.cardId === undefined ? null : cardState(stored.cardId, deps.cardOf(stored.cardId))
    return reply.header("cache-control", "no-store").send({ id: stored.id, at: stored.at, agent: stored.agent, spaceId: stored.spaceId, artifact: stored.artifact, card })
  })
}
