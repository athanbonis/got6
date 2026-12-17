import type { FastifyInstance } from "fastify"
import type { VisualGate } from "./visualGate.js"

const BODY_LIMIT = 4096

// What the visual check found for one page, for the held chip and the "Checked" badge. Reading only; nothing is run here.
export function registerVisualRoutes(app: FastifyInstance, deps: { gate: VisualGate }): void {
  app.post("/api/visual-check", { bodyLimit: BODY_LIMIT }, async (request, reply) => {
    const body: unknown = request.body
    const value = typeof body === "object" && body !== null && "path" in body ? body.path : undefined
    if (typeof value !== "string" || value.length > 1024) return reply.code(400).send({ error: "bad_path" })
    return deps.gate.view(value)
  })
}
