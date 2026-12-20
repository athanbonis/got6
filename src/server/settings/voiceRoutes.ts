import { createReadStream, statSync } from "node:fs"
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify"
import { fromLead } from "../core/leadHeader.js"
import type { VoiceModels } from "./voiceModels.js"

// Where transformers.js reads the model from (env.localModelPath): /voice-models/<repo>/<file>.
export const VOICE_FILES_PREFIX = "/voice-models/"

// Owner only. Files are served only when they are exact manifest entries that passed their check.
export function registerVoiceRoutes(app: FastifyInstance, voice: VoiceModels): void {
  const owner = (request: FastifyRequest, reply: FastifyReply): boolean => {
    if (!fromLead(request)) return true
    void reply.code(403).send({ error: "forbidden" })
    return false
  }
  const known = (id: string): boolean => voice.status(id).total > 0

  app.post<{ Params: { id: string } }>("/api/voice-model/:id/download", async (request, reply) => {
    if (!owner(request, reply)) return reply
    const started = await voice.start(request.params.id)
    if (started.ok) return reply.code(202).send(voice.status(request.params.id))
    return started.error === "unknown" ? reply.code(404).send({ error: "not_found" }) : reply.code(403).send({ error: "voice_off" })
  })

  app.get<{ Params: { id: string } }>("/api/voice-model/:id", async (request, reply) => (known(request.params.id) ? voice.status(request.params.id) : reply.code(404).send({ error: "not_found" })))

  app.delete<{ Params: { id: string } }>("/api/voice-model/:id", async (request, reply) => {
    if (!owner(request, reply)) return reply
    return (await voice.remove(request.params.id)) ? { ok: true } : reply.code(404).send({ error: "not_found" })
  })

  app.delete("/api/voice-model", async (request, reply) => {
    if (!owner(request, reply)) return reply
    await voice.remove(null)
    return { ok: true }
  })

  app.get<{ Params: { "*": string } }>(`${VOICE_FILES_PREFIX}*`, async (request, reply) => {
    const rest = request.params["*"]
    const cut = rest.split("/")
    // <owner>/<repo>/<file path...>; looked up as an exact manifest entry, never joined onto a folder.
    const file = cut.length >= 3 ? voice.fileFor(`${cut[0]}/${cut[1]}`, cut.slice(2).join("/")) : null
    if (file === null) return reply.code(404).send({ error: "not_found" })
    // Content-Length matters: without it transformers.js fetches each file a second time just to learn its size, and
    // grows its buffer chunk by chunk, which on a phone over a slow link never finishes in time.
    return reply.header("cache-control", "no-cache").header("content-length", statSync(file).size).type(file.endsWith(".json") ? "application/json" : "application/octet-stream").send(createReadStream(file))
  })
}
