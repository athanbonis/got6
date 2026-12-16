import type { FastifyInstance } from "fastify"
import { stringParam } from "../core/requestParams.js"

// Cancel on the chat's "Usage limit reached" line: that agent does not go on by itself. 404 when that wait is over.

export function registerLimitWaitRoutes(app: FastifyInstance, deps: { cancel: (id: string) => Promise<boolean> }): void {
  app.delete("/api/limit-waits/:id", async (request, reply) => ((await deps.cancel(stringParam(request, "id"))) ? reply.code(204).send() : reply.code(404).send({ error: "not_found" })))
}
