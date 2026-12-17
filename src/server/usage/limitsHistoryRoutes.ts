import type { FastifyInstance } from "fastify"
import type { LimitsHistory } from "./limitsHistory.js"

// The last 7 days of each account's limits, for the Usage page chart. Read only.
export function registerLimitsHistoryRoutes(app: FastifyInstance, deps: { history: Pick<LimitsHistory, "read">; now?: () => number }): void {
  app.get("/api/limits-history", async (_request, reply) => {
    const now = (deps.now ?? Date.now)()
    return reply.header("Cache-Control", "no-store").send({ now, accounts: await deps.history.read(now) })
  })
}
