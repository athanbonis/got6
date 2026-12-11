import type { FastifyInstance } from "fastify"
import { isRecord } from "../../shared/guards.js"
import type { EngineSnapshot } from "../engine/engine.js"
import type { WithFreshSnapshot } from "../engine/freshGuard.js"
import type { Handovers } from "./handover.js"
import type { Notebooks } from "./notebooks.js"
import type { SpaceHomes } from "../spaces/spaceHomes.js"
import { stringField, stringParam } from "../core/requestParams.js"
import { fromLead, MINE_BODY } from "../core/leadHeader.js"

export interface HandoverRouteDeps {
  poller: { current(): EngineSnapshot | null }
  withFreshSnapshot: WithFreshSnapshot
  handovers: Handovers
  notebooks: Notebooks
  spaceHomes: Pick<SpaceHomes, "autoHandover" | "setAutoHandover">
  // Agents the owner marked "mine": the lead may not hand them over. Without it, the lead may hand over none.
  isMine?: (agent: EngineSnapshot["agents"][number]) => boolean
}

const BODY_LIMIT = 1024

// "Hand over to a fresh session" and the agent's read-only notebook.
export function registerHandoverRoutes(app: FastifyInstance, deps: HandoverRouteDeps): void {
  const { poller, withFreshSnapshot, handovers, notebooks, spaceHomes } = deps

  // The space's "Hand over at 85%" switch; on unless turned off.
  app.get("/api/spaces/:workspaceId/auto-handover", async (request, reply) => {
    const space = poller.current()?.spaces.find((candidate) => candidate.id === stringParam(request, "workspaceId"))
    if (!space) return reply.code(404).send({ error: "not_found" })
    return reply.send({ on: spaceHomes.autoHandover(space) })
  })

  // Under the shared guard, so it never changes in the middle of the rule's decision.
  app.put("/api/spaces/:workspaceId/auto-handover", { bodyLimit: BODY_LIMIT }, async (request, reply) =>
    withFreshSnapshot(reply, async (fresh) => {
      const space = fresh.spaces.find((candidate) => candidate.id === stringParam(request, "workspaceId"))
      if (!space) return reply.code(404).send({ error: "not_found" })
      const on = isRecord(request.body) ? request.body.on : undefined
      if (typeof on !== "boolean") return reply.code(400).send({ error: "bad_value" })
      try {
        await spaceHomes.setAutoHandover(space, on)
      } catch {
        return reply.code(500).send({ error: "save_failed" })
      }
      return reply.code(204).send()
    }),
  )

  // Asks the idle agent once for its notebook; the rest follows when the reply comes (see Handovers.check).
  app.post("/api/agents/:paneId/handover", { bodyLimit: BODY_LIMIT }, async (request, reply) => {
    const expectName = stringField(request.body, "expectName")
    if (expectName === null) return reply.code(400).send({ error: "invalid_body" })
    return withFreshSnapshot(reply, async (fresh) => {
      const agent = fresh.agents.find((candidate) => candidate.paneId === stringParam(request, "paneId"))
      if (agent && fromLead(request) && deps.isMine?.(agent) !== false) return reply.code(403).send(MINE_BODY)
      const result = await handovers.begin(fresh, stringParam(request, "paneId"), expectName, null)
      return result.ok ? reply.code(202).send() : reply.code(result.status).send({ error: result.error })
    })
  })

  // After a late or empty notebook: "go" hands over with the notebook as it is, "cancel" keeps the session.
  app.post("/api/agents/:paneId/handover/choice", { bodyLimit: BODY_LIMIT }, async (request, reply) => {
    const choice = isRecord(request.body) ? request.body.choice : undefined
    if (choice !== "go" && choice !== "cancel") return reply.code(400).send({ error: "invalid_body" })
    return withFreshSnapshot(reply, async (fresh) => {
      const result = await handovers.choose(fresh, stringParam(request, "paneId"), choice)
      return result.ok ? reply.code(204).send() : reply.code(result.status).send({ error: result.error })
    })
  })

  app.get("/api/agents/:paneId/notebook", async (request, reply) => {
    const paneId = stringParam(request, "paneId")
    if (!poller.current()?.agents.some((agent) => agent.paneId === paneId)) return reply.code(404).send({ error: "not_found" })
    const text = await notebooks.read(paneId).catch(() => null)
    return reply.send({ text })
  })
}
