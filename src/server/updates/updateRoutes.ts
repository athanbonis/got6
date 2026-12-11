import type { FastifyInstance } from "fastify"
import { fromLead } from "../core/leadHeader.js"
import type { SelfUpdate } from "./selfUpdate.js"

const STATUS = { not_supported: 409, none: 409, busy: 409 } as const

// The update notice's buttons. The owner's alone: never the lead's own calls.
export function registerUpdateRoutes(app: FastifyInstance, updates: SelfUpdate): void {
  app.get("/api/update", async () => updates.view())

  app.post("/api/update", async (request, reply) => {
    if (fromLead(request)) return reply.code(403).send({ error: "forbidden" })
    const result = updates.schedule()
    if (result !== "ok") return reply.code(STATUS[result]).send({ error: result })
    return reply.send(updates.view())
  })

  // The Check for updates button: checks now, or returns the last result inside a minute.
  app.post("/api/update/check", async (request, reply) => {
    if (fromLead(request)) return reply.code(403).send({ error: "forbidden" })
    const { view, error } = await updates.checkFresh()
    if (error !== null) return reply.code(502).send({ error: "check_failed", message: error })
    return reply.send(view)
  })

  app.post("/api/update/cancel", async (request, reply) => {
    if (fromLead(request)) return reply.code(403).send({ error: "forbidden" })
    if (!updates.cancel()) return reply.code(409).send({ error: "nothing_to_cancel" })
    return reply.send(updates.view())
  })
}
