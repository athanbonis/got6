import type { FastifyInstance } from "fastify"
import { isRecord } from "../../shared/guards.js"
import { isCapChoice } from "../../shared/spendCap.js"
import { checkSpendOverride } from "../../shared/spendOverride.js"
import type { EngineSnapshot } from "../engine/engine.js"
import type { WithFreshSnapshot } from "../engine/freshGuard.js"
import { stringParam } from "../core/requestParams.js"
import type { SpaceHomes } from "../spaces/spaceHomes.js"
import type { SpendCap } from "./spendCap.js"

export interface SpendCapRouteDeps {
  poller: { current(): EngineSnapshot | null }
  withFreshSnapshot: WithFreshSnapshot
  spaceHomes: Pick<SpaceHomes, "spendCap" | "setSpendCap">
  spendCap: SpendCap
}

// A space's daily token caps (off when empty), and the owner's answer on a paused agent's card.
export function registerSpendCapRoutes(app: FastifyInstance, deps: SpendCapRouteDeps): void {
  const { poller, withFreshSnapshot, spaceHomes, spendCap } = deps
  app.get("/api/spaces/:workspaceId/spend-cap", async (request, reply) => {
    const space = poller.current()?.spaces.find((candidate) => candidate.id === stringParam(request, "workspaceId"))
    if (!space) return reply.code(404).send({ error: "not_found" })
    return reply.send(spaceHomes.spendCap(space))
  })
  app.put("/api/spaces/:workspaceId/spend-cap", { bodyLimit: 1024 }, async (request, reply) =>
    withFreshSnapshot(reply, async (fresh) => {
      const space = fresh.spaces.find((candidate) => candidate.id === stringParam(request, "workspaceId"))
      if (!space) return reply.code(404).send({ error: "not_found" })
      const body = isRecord(request.body) ? request.body : {}
      const agent = checkSpendOverride(body.agent)
      const whole = checkSpendOverride(body.space)
      if (agent === undefined || whole === undefined) return reply.code(400).send({ error: "bad_value" })
      try {
        await spaceHomes.setSpendCap(space, { agent, space: whole })
      } catch {
        return reply.code(500).send({ error: "save_failed" })
      }
      spendCap.sync(fresh)
      return reply.code(204).send()
    }),
  )
  // Each choice acts once and only on the agent the card was raised for; the check is on a fresh snapshot under the shared guard.
  app.post("/api/spend-caps/:id", { bodyLimit: 1024 }, async (request, reply) =>
    withFreshSnapshot(reply, async (fresh) => {
      const choice = isRecord(request.body) ? request.body.choice : undefined
      if (!isCapChoice(choice)) return reply.code(400).send({ error: "bad_choice" })
      const result = await spendCap.answer(stringParam(request, "id"), choice, fresh)
      if (result === "gone") return reply.code(404).send({ error: "ask_gone" })
      if (result === "changed") return reply.code(409).send({ error: "agent_changed" })
      if (result === "failed") return reply.code(502).send({ error: "engine_failed" })
      spendCap.sync(fresh)
      return reply.code(204).send()
    }),
  )
}
