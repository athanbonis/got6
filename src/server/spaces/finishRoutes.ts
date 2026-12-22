import type { FastifyInstance } from "fastify"
import { parseFinish } from "../../shared/projectFinish.js"
import type { SpacePlan } from "../../shared/leadPlan.js"
import { stringParam } from "../core/requestParams.js"
import type { EngineSnapshot, EngineSpace } from "../engine/engine.js"
import type { WithFreshSnapshot } from "../engine/freshGuard.js"
import type { SpaceHomes } from "./spaceHomes.js"

export interface FinishDeps {
  spaceHomes: Pick<SpaceHomes, "finish" | "setFinish">
  plans: () => Record<string, SpacePlan>
  // The spaces a waiting follow-up belongs to.
  followUpSpaces: () => Iterable<string>
}

// The spaces with work in them: an agent, a plan with steps, or a follow-up.
export function spacesAtWork(snapshot: Pick<EngineSnapshot, "agents">, plans: Record<string, SpacePlan>, followUpSpaces: Iterable<string>): Set<string> {
  const planned = Object.entries(plans).flatMap(([id, plan]) => (plan.items.length > 0 ? [id] : []))
  return new Set([...snapshot.agents.map((agent) => agent.workspaceId), ...planned, ...followUpSpaces])
}

// New work takes "Finished" off, so the project's mark is back and stays when that work ends. "Keep" is about PRs only.
export async function dropFinished(snapshot: EngineSnapshot, deps: FinishDeps): Promise<void> {
  const marked = snapshot.spaces.filter((space: EngineSpace) => deps.spaceHomes.finish(space)?.said === "finished")
  if (marked.length === 0) return
  const atWork = spacesAtWork(snapshot, deps.plans(), deps.followUpSpaces())
  for (const space of marked) if (atWork.has(space.id)) await deps.spaceHomes.setFinish(space, null)
}

// "Finished" and "Keep" in the shell view. The page sends the PRs it showed, so one opened meanwhile still counts as new.
export function registerFinishRoutes(app: FastifyInstance, deps: FinishDeps & { withFreshSnapshot: WithFreshSnapshot }): void {
  app.put("/api/spaces/:workspaceId/finish", { bodyLimit: 64 * 1024 }, async (request, reply) =>
    deps.withFreshSnapshot(reply, async (fresh) => {
      const space = fresh.spaces.find((candidate) => candidate.id === stringParam(request, "workspaceId"))
      if (!space) return reply.code(404).send({ error: "not_found" })
      const finish = parseFinish(request.body)
      if (finish === null) return reply.code(400).send({ error: "bad_value" })
      if (finish.said === "finished" && spacesAtWork(fresh, deps.plans(), deps.followUpSpaces()).has(space.id)) return reply.code(409).send({ error: "at_work" })
      try {
        await deps.spaceHomes.setFinish(space, finish)
      } catch {
        return reply.code(500).send({ error: "save_failed" })
      }
      return reply.code(204).send()
    }),
  )
}
