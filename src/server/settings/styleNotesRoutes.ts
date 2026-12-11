import type { FastifyInstance } from "fastify"
import { isRecord } from "../../shared/guards.js"
import { fromLead } from "../core/leadHeader.js"
import type { StyleNotes } from "./styleNotes.js"

const BODY_LIMIT = 16 * 1024

// The owner's view of the lead's style notes. Changes are owner only: the lead has note_style, which adds one line.
export function registerStyleNotesRoutes(app: FastifyInstance, notes: StyleNotes): void {
  app.get("/api/style-notes", async () => ({ text: await notes.read() }))

  app.put("/api/style-notes", { bodyLimit: BODY_LIMIT }, async (request, reply) => {
    if (fromLead(request)) return reply.code(403).send({ error: "forbidden" })
    const saved = await notes.set(isRecord(request.body) ? request.body.text : undefined)
    return saved.ok ? { text: saved.text } : reply.code(400).send({ error: saved.error })
  })

  app.delete("/api/style-notes", async (request, reply) => {
    if (fromLead(request)) return reply.code(403).send({ error: "forbidden" })
    await notes.reset()
    return { text: "" }
  })
}
