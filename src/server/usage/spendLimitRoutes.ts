import type { FastifyInstance } from "fastify"
import { isRecord } from "../../shared/guards.js"
import { checkSpendOverride } from "../../shared/spendOverride.js"
import type { EngineSnapshot } from "../engine/engine.js"
import type { WithFreshSnapshot } from "../engine/freshGuard.js"
import { stringParam } from "../core/requestParams.js"
import type { SpaceHomes } from "../spaces/spaceHomes.js"

export interface SpendLimitRouteDeps {
  poller: { current(): EngineSnapshot | null }
  withFreshSnapshot: WithFreshSnapshot
  spaceHomes: Pick<SpaceHomes, "spendLimit" | "setSpendLimit">
  // The global space budget, for the field's placeholder.
  globalTokens: () => number
}

// A space's own daily token limit for the spending warning; empty (null) uses the global one.
export function registerSpendLimitRoutes(app: FastifyInstance, deps: SpendLimitRouteDeps): void {
  const { poller, withFreshSnapshot, spaceHomes } = deps
  app.get("/api/spaces/:workspaceId/spend-limit", async (request, reply) => {
    const space = poller.current()?.spaces.find((candidate) => candidate.id === stringParam(request, "workspaceId"))
    if (!space) return reply.code(404).send({ error: "not_found" })
    return reply.send({ tokens: spaceHomes.spendLimit(space), global: deps.globalTokens() })
  })
  app.put("/api/spaces/:workspaceId/spend-limit", { bodyLimit: 1024 }, async (request, reply) =>
    withFreshSnapshot(reply, async (fresh) => {
      const space = fresh.spaces.find((candidate) => candidate.id === stringParam(request, "workspaceId"))
      if (!space) return reply.code(404).send({ error: "not_found" })
      const tokens = checkSpendOverride(isRecord(request.body) ? request.body.tokens : undefined)
      if (tokens === undefined) return reply.code(400).send({ error: "bad_value" })
      try {
        await spaceHomes.setSpendLimit(space, tokens)
      } catch {
        return reply.code(500).send({ error: "save_failed" })
      }
      return reply.code(204).send()
    }),
  )
}
