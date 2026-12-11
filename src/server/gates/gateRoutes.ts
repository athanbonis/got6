import type { FastifyInstance } from "fastify"
import { isRecord } from "../../shared/guards.js"
import { leadSummary, type CardBrief } from "../../shared/prCard.js"
import { parseSlotSettings } from "../../shared/qualityGate.js"
import type { EngineSnapshot } from "../engine/engine.js"
import type { WithFreshSnapshot } from "../engine/freshGuard.js"
import { fromLead } from "../core/leadHeader.js"
import { raiseCardWhenDone, type GateDeps, type QualityGate } from "./qualityGate.js"
import { stringField, stringParam } from "../core/requestParams.js"

type SnapshotAgent = EngineSnapshot["agents"][number]

export interface GateRouteDeps {
  gate: QualityGate
  cards: Pick<GateDeps, "store" | "raise" | "spaceOf">
  poller: { current(): EngineSnapshot | null }
  withFreshSnapshot: WithFreshSnapshot
  // Can take a typed message now.
  isIdle: (agent: SnapshotAgent) => boolean
  // Agents with an open PR, for the lead summary.
  hasPr: (agent: SnapshotAgent) => boolean
}

const BODY_LIMIT = 2048
const MAX_SUMMARY_AGENTS = 12

// The quality gate: reading is free; asking an agent for checks is the owner's action, under the shared guard.
export function registerGateRoutes(app: FastifyInstance, deps: GateRouteDeps): void {
  const { gate, poller, withFreshSnapshot } = deps
  const find = (paneId: string): SnapshotAgent | undefined => poller.current()?.agents.find((agent) => agent.paneId === paneId)

  app.get("/api/agents/:paneId/gate", async (request, reply) => {
    const agent = find(stringParam(request, "paneId"))
    if (!agent) return reply.code(404).send({ error: "not_found" })
    const view = await gate.view(agent).catch(() => null)
    return view === null ? reply.code(404).send({ error: "no_checkout" }) : view
  })

  // Asks the idle agent once per commit for the checks the repo does not already have. Same agent, or "changed".
  app.post("/api/agents/:paneId/gate/ask", { bodyLimit: BODY_LIMIT }, async (request, reply) => {
    const expectName = stringField(request.body, "expectName")
    if (expectName === null) return reply.code(400).send({ error: "invalid_body" })
    return withFreshSnapshot(reply, async (fresh) => {
      const agent = fresh.agents.find((candidate) => candidate.paneId === stringParam(request, "paneId"))
      if (!agent) return reply.code(404).send({ error: "not_found" })
      if (agent.name.toLowerCase() !== expectName.toLowerCase()) return reply.code(409).send({ error: "changed" })
      if (!deps.isIdle(agent)) return reply.code(409).send({ error: "not_idle" })
      const result = await gate.ask(agent).catch(() => null)
      if (result === null) return reply.code(502).send({ error: "gate_failed" })
      if (!result.ok && result.error === "nothing_to_ask") {
        const carded = await raiseCardWhenDone(deps.cards, gate, agent).catch(() => false)
        return reply.send({ asked: [], carded })
      }
      if (!result.ok) return reply.code(result.error === "no_checkout" ? 404 : 502).send({ error: result.error })
      return reply.send({ asked: result.asked, carded: false })
    })
  })

  app.get("/api/agents/:paneId/gate/settings", async (request, reply) => {
    const agent = find(stringParam(request, "paneId"))
    if (!agent) return reply.code(404).send({ error: "not_found" })
    return (await gate.settings(agent)) ?? reply.code(404).send({ error: "not_found" })
  })

  app.put("/api/agents/:paneId/gate/settings", { bodyLimit: BODY_LIMIT }, async (request, reply) => {
    const agent = find(stringParam(request, "paneId"))
    if (!agent) return reply.code(404).send({ error: "not_found" })
    const raw = isRecord(request.body) ? request.body.settings : undefined
    if (!isRecord(raw)) return reply.code(400).send({ error: "invalid_body" })
    await gate.setSettings(agent, parseSlotSettings(raw))
    return reply.code(204).send()
  })

  // The Settings page: one setting per slot, for every repo with none of its own.
  app.get("/api/gate/defaults", async (_request, reply) => reply.send({ settings: gate.defaults() }))

  app.put("/api/gate/defaults", { bodyLimit: BODY_LIMIT }, async (request, reply) => {
    if (fromLead(request)) return reply.code(403).send({ error: "forbidden" })
    const raw = isRecord(request.body) ? request.body.settings : undefined
    if (!isRecord(raw)) return reply.code(400).send({ error: "invalid_body" })
    await gate.setDefaults(parseSlotSettings(raw))
    return reply.code(204).send()
  })

  // One line across agents that have an open PR.
  app.get("/api/gate/summary", async (_request, reply) => {
    const agents = (poller.current()?.agents ?? []).filter(deps.hasPr).slice(0, MAX_SUMMARY_AGENTS)
    const briefs: CardBrief[] = []
    for (const agent of agents) {
      const brief = await gate.brief(agent).catch(() => null)
      if (brief !== null) briefs.push(brief)
    }
    return reply.send({ summary: leadSummary(briefs) })
  })
}
