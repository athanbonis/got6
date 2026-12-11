import type { FastifyInstance } from "fastify"
import { adapterFor } from "./adapters.js"
import type { EngineCommandList } from "./engineCommandList.js"
import type { EngineSnapshot } from "./engine.js"
import { stringParam } from "../core/requestParams.js"

export interface CommandRouteDeps {
  poller: { current(): EngineSnapshot | null; tick(): Promise<EngineSnapshot | null> }
  // What each engine reported at its runs' start; without it the agent's own commands on disk are all there is.
  engineCommands?: EngineCommandList
  // The model chosen for the agent, when one is; the list of the model it last started with is used otherwise.
  modelOf?: (agent: { paneId: string; name: string }) => string | null
}

// The agent's own slash commands and skills, listed for the composer; nothing is run.
export function registerCommandRoute(app: FastifyInstance, deps: CommandRouteDeps): void {
  app.get("/api/agents/:paneId/commands", async (request, reply) => {
    const snapshot = deps.poller.current() ?? (await deps.poller.tick().catch(() => null))
    if (!snapshot) return reply.code(502).send({ error: "engine_failed" })
    const agent = snapshot.agents.find((candidate) => candidate.paneId === stringParam(request, "paneId"))
    if (!agent) return reply.code(404).send({ error: "not_found" })
    const list = adapterFor(agent.agentType)?.commands
    const engineNames = deps.engineCommands?.get(agent.agentType, deps.modelOf?.(agent) ?? null) ?? null
    return list ? list(agent.cwd, engineNames).catch(() => []) : []
  })
}
