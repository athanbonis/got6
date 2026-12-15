import type { FastifyInstance } from "fastify"
import { isRecord } from "../../shared/guards.js"
import type { EngineSnapshot } from "../engine/engine.js"
import type { WithFreshSnapshot } from "../engine/freshGuard.js"
import { setLeadMessagesOn } from "../spaces/cardActionApply.js"
import { stringParam } from "../core/requestParams.js"
import type { SpaceHomes } from "../spaces/spaceHomes.js"

export interface LeadMessagesRouteDeps {
  poller: { current(): EngineSnapshot | null }
  withFreshSnapshot: WithFreshSnapshot
  spaceHomes: Pick<SpaceHomes, "leadMessages" | "setLeadMessages">
}

const BODY_LIMIT = 1024

// A space's "Let the lead message agents here" switch, edited from its Settings tab. Off: the lead can't send to auto-mode agents there.
export function registerLeadMessagesRoutes(app: FastifyInstance, deps: LeadMessagesRouteDeps): void {
  const { poller, withFreshSnapshot, spaceHomes } = deps

  app.get("/api/spaces/:workspaceId/lead-messages", async (request, reply) => {
    const space = poller.current()?.spaces.find((candidate) => candidate.id === stringParam(request, "workspaceId"))
    if (!space) return reply.code(404).send({ error: "not_found" })
    return reply.send({ on: spaceHomes.leadMessages(space) })
  })

  // Under the shared guard, so it never changes in the middle of a lead's send.
  app.put("/api/spaces/:workspaceId/lead-messages", { bodyLimit: BODY_LIMIT }, async (request, reply) =>
    withFreshSnapshot(reply, async (fresh) => {
      const workspaceId = stringParam(request, "workspaceId")
      if (!fresh.spaces.some((candidate) => candidate.id === workspaceId)) return reply.code(404).send({ error: "not_found" })
      const on = isRecord(request.body) ? request.body.on : undefined
      if (typeof on !== "boolean") return reply.code(400).send({ error: "bad_value" })
      try {
        const result = await setLeadMessagesOn(spaceHomes, fresh, workspaceId, on)
        if (result === "gone") return reply.code(404).send({ error: "not_found" })
      } catch {
        return reply.code(500).send({ error: "save_failed" })
      }
      return reply.code(204).send()
    }),
  )
}
