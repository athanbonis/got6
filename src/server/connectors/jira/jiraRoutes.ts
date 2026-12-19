import type { FastifyError, FastifyInstance, FastifyReply, FastifyRequest } from "fastify"
import { fromLead } from "../../core/leadHeader.js"
import type { JiraStore } from "./jiraStore.js"

const BODY_LIMIT = 8192

// A reply for a body that could not be read: a code only, since the body holds a token.
function badBody(error: FastifyError, _request: FastifyRequest, reply: FastifyReply): void {
  const status = error.statusCode !== undefined && error.statusCode >= 400 && error.statusCode < 500 ? error.statusCode : 500
  void reply.code(status).send({ error: status === 413 ? "too_large" : status < 500 ? "bad_value" : "failed" })
}

// Owner only, never the lead's calls. Replies hold the site, the email and a flag, never the token.
export function registerJiraRoutes(app: FastifyInstance, store: JiraStore): void {
  app.get("/api/connectors/jira", async () => store.status())

  app.put("/api/connectors/jira", { bodyLimit: BODY_LIMIT, errorHandler: badBody }, async (request, reply) => {
    if (fromLead(request)) return reply.code(403).send({ error: "forbidden" })
    try {
      return (await store.set(request.body)) ? reply.send(store.status()) : reply.code(400).send({ error: "bad_value" })
    } catch {
      return reply.code(500).send({ error: "save_failed" })
    }
  })

  app.delete("/api/connectors/jira", async (request, reply) => {
    if (fromLead(request)) return reply.code(403).send({ error: "forbidden" })
    try {
      await store.clear()
      return reply.code(204).send()
    } catch {
      return reply.code(500).send({ error: "save_failed" })
    }
  })
}
