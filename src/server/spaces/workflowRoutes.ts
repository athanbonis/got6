import { kitTemplatesDir } from "../kit/kitAssets.js"
import type { FastifyInstance } from "fastify"
import { agentGuidance, ATTACH_TOOL, STEPS_TOOL, WAIT_TOOL } from "../../shared/agentGuidance.js"
import { isRecord } from "../../shared/guards.js"
import type { EngineSnapshot } from "../engine/engine.js"
import type { WithFreshSnapshot } from "../engine/freshGuard.js"
import { fromLead } from "../core/leadHeader.js"
import { stringParam } from "../core/requestParams.js"
import type { SpaceHomes } from "./spaceHomes.js"

// An agent kind as the prompt view shows it.
export interface GuidanceKind {
  kind: string
  // Its runs are told Got6's guidance at start.
  delivered: boolean
  // A protocol session: told the base text only.
  session: boolean
  // Its runs reach Got6's MCP tools (report_steps, attach_repo).
  tools: boolean
}

export interface WorkflowRouteDeps {
  poller: { current(): EngineSnapshot | null }
  withFreshSnapshot: WithFreshSnapshot
  spaceHomes: Pick<SpaceHomes, "workflow" | "workflowSource" | "setWorkflow">
  kinds: readonly GuidanceKind[]
  // The text an agent's last run start was told; null when none since Got6 started.
  sent?: (paneId: string) => string | null
}

const BODY_LIMIT = 1024

// What each kind is told in a space, from the same agentGuidance call the engine makes. Never the lead's (it gets none).
export function guidanceByKind(pack: boolean, kinds: readonly GuidanceKind[]): { kind: string; text: string; delivered: boolean }[] {
  return kinds.map((entry) => {
    const guidance = agentGuidance({ lead: false, pack, tools: entry.tools ? [STEPS_TOOL, ATTACH_TOOL, WAIT_TOOL] : [], kitDir: kitTemplatesDir() })
    return { kind: entry.kind, text: entry.session ? guidance.base : guidance.text, delivered: entry.delivered }
  })
}

// The space's workflow pack switch and the read-only "What Got6 adds for agents" view.
export function registerWorkflowRoutes(app: FastifyInstance, deps: WorkflowRouteDeps): void {
  const { poller, withFreshSnapshot, spaceHomes } = deps

  app.get("/api/spaces/:workspaceId/agent-guidance", async (request, reply) => {
    const snapshot = poller.current()
    const space = snapshot?.spaces.find((candidate) => candidate.id === stringParam(request, "workspaceId"))
    if (!space) return reply.code(404).send({ error: "not_found" })
    const pack = spaceHomes.workflow(space) === "owner"
    const query = isRecord(request.query) ? request.query : {}
    const paneId = typeof query.paneId === "string" ? query.paneId : null
    // Only an agent of this space.
    const agent = paneId === null ? null : (snapshot?.agents.find((candidate) => candidate.paneId === paneId && candidate.workspaceId === space.id) ?? null)
    const sent = agent === null ? undefined : (deps.sent?.(agent.paneId) ?? null)
    return reply.send({ pack, source: spaceHomes.workflowSource(space), perEngine: guidanceByKind(pack, deps.kinds), ...(sent === undefined ? {} : { sent }) })
  })

  // Under the shared guard, like the other space switches. Runs already going keep what they were told. The owner's
  // switch: the lead's in-process calls are refused, as for repo trust.
  app.put("/api/spaces/:workspaceId/workflow", { bodyLimit: BODY_LIMIT }, async (request, reply) => {
    if (fromLead(request)) return reply.code(403).send({ error: "forbidden" })
    return withFreshSnapshot(reply, async (fresh) => {
      const space = fresh.spaces.find((candidate) => candidate.id === stringParam(request, "workspaceId"))
      if (!space) return reply.code(404).send({ error: "not_found" })
      const on = isRecord(request.body) ? request.body.on : undefined
      if (typeof on !== "boolean") return reply.code(400).send({ error: "bad_value" })
      try {
        await spaceHomes.setWorkflow(space, on ? "owner" : "off")
      } catch {
        return reply.code(500).send({ error: "save_failed" })
      }
      return reply.code(204).send()
    })
  })
}
