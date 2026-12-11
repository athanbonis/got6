import type { FastifyInstance } from "fastify"
import type { WithFreshSnapshot } from "../engine/freshGuard.js"
import { stringParam } from "../core/requestParams.js"
import type { SpaceHomes } from "./spaceHomes.js"

// The owner clears the limits an integration left on a space; agents started or resumed after that get none.
export function registerSpaceLimitsRoutes(app: FastifyInstance, deps: { withFreshSnapshot: WithFreshSnapshot; spaceHomes: SpaceHomes }): void {
  const { withFreshSnapshot, spaceHomes } = deps
  app.delete("/api/spaces/:workspaceId/limits", async (request, reply) =>
    withFreshSnapshot(reply, async (fresh) => {
      const space = fresh.spaces.find((candidate) => candidate.id === stringParam(request, "workspaceId"))
      if (!space) return reply.code(404).send({ error: "not_found" })
      try {
        await spaceHomes.setLimits(space, null)
      } catch {
        return reply.code(500).send({ error: "save_failed" })
      }
      return reply.code(204).send()
    }),
  )
}
