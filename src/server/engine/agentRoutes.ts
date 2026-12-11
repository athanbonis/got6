import type { FastifyInstance } from "fastify"
import { isAvatarChoice } from "../../shared/avatars.js"
import { isRecord } from "../../shared/guards.js"
import { adapterFor, effortOption, modelOption } from "./adapters.js"
import type { AgentSettings } from "./agentSettings.js"
import { setMineOn } from "../spaces/cardActionApply.js"
import type { WithFreshSnapshot } from "./freshGuard.js"
import type { ChangeResult, EngineSnapshot } from "./engine.js"
import { freshNoteText } from "../handover/freshStart.js"
import { stringField, stringParam } from "../core/requestParams.js"
import { fromLead, MINE_BODY } from "../core/leadHeader.js"

type SnapshotAgent = EngineSnapshot["agents"][number]

export interface AgentRouteDeps {
  settings: AgentSettings
  poller: { tick(): Promise<EngineSnapshot | null> }
  withFreshSnapshot: WithFreshSnapshot
  // Not running a turn in any sense the send path knows: no turn, no helpers, nothing being written.
  isIdle: (agent: SnapshotAgent) => boolean
  // Panes whose model is being switched; the send path refuses them meanwhile.
  switching: Set<string>
  // Ends the agent's process, keeping its session, so its next message starts with the new model.
  stopRun: (paneId: string) => Promise<void>
  // Queues the note in call order before its first await.
  addNote: (agent: SnapshotAgent, text: string) => Promise<void>
  // Ends the agent's session and starts a new one in cwd (null: its usual folder); absent when the engine cannot.
  startFresh?: (paneId: string, cwd: string | null) => Promise<ChangeResult>
  // The folder a fresh session starts in; null or absent: the agent's usual folder.
  freshFolderOf?: (agent: SnapshotAgent) => Promise<string | null>
  // Told once a fresh session started, so its first message carries the space's context again.
  freshStarted?: (agent: SnapshotAgent) => void
}

export function switchedNoteText(name: string, label: string): string {
  return `${name} switches to ${label} from its next message.`
}

export function effortText(label: string | null): string {
  return `${label ?? "default"} effort`
}

// Per-agent switches the owner sets from the chat.
export function registerAgentRoutes(app: FastifyInstance, deps: AgentRouteDeps): void {
  const { settings, poller, withFreshSnapshot, isIdle, switching, stopRun, addNote } = deps

  // The owner's /clear: a new session for the idle agent, so Got6 never resumes the old one. Nothing is typed into the agent.
  app.post("/api/agents/:paneId/fresh", async (request, reply) => {
    const expectName = stringField(request.body, "expectName")
    if (expectName === null) return reply.code(400).send({ error: "invalid_body" })
    return withFreshSnapshot(reply, async (fresh) => {
      const agent = fresh.agents.find((candidate) => candidate.paneId === stringParam(request, "paneId"))
      if (!agent) return reply.code(404).send({ error: "not_found" })
      if (expectName.toLowerCase() !== agent.name.toLowerCase()) return reply.code(409).send({ error: "changed" })
      if (fromLead(request) && settings.mine(agent)) return reply.code(403).send(MINE_BODY)
      const startFresh = deps.startFresh
      if (!startFresh || !adapterFor(agent.agentType)) return reply.code(422).send({ error: "unsupported_agent" })
      if (!isIdle(agent) || switching.has(agent.paneId)) return reply.code(409).send({ error: "agent_busy" })
      // Claimed before the first await, so no send slips in to the old session.
      switching.add(agent.paneId)
      let result: ChangeResult
      try {
        const folder = (await deps.freshFolderOf?.(agent).catch(() => null)) ?? null
        result = await startFresh(agent.paneId, folder)
      } finally {
        switching.delete(agent.paneId)
      }
      if (!result.ok) return reply.code(result.error === "not_found" ? 404 : 502).send({ error: result.error === "not_found" ? "not_found" : "engine_failed" })
      deps.freshStarted?.(agent)
      await addNote(agent, freshNoteText(agent.name))
      return reply.code(204).send()
    })
  })

  // Keyed by the agent's name now, so a rename the last poll missed must not file it under the old one.
  app.put("/api/agents/:paneId/delegate", async (request, reply) => {
    const on = isRecord(request.body) ? request.body.on : undefined
    if (typeof on !== "boolean") return reply.code(400).send({ error: "invalid_body" })
    const fresh = await poller.tick().catch(() => null)
    if (!fresh) return reply.code(502).send({ error: "engine_failed" })
    const agent = fresh.agents.find((candidate) => candidate.paneId === stringParam(request, "paneId"))
    if (!agent) return reply.code(404).send({ error: "not_found" })
    if (!adapterFor(agent.agentType)) return reply.code(422).send({ error: "unsupported_agent" })
    if (fromLead(request) && settings.mine(agent)) return reply.code(403).send(MINE_BODY)
    await settings.setDelegate(agent, on)
    return reply.code(204).send()
  })

  // "Mine": the lead may only read this agent. Under the shared guard, so it never changes in the middle of a lead's send.
  app.put("/api/agents/:paneId/mine", async (request, reply) => {
    const expectName = stringField(request.body, "expectName")
    const on = isRecord(request.body) ? request.body.on : undefined
    if (expectName === null || typeof on !== "boolean") return reply.code(400).send({ error: "invalid_body" })
    return withFreshSnapshot(reply, async (fresh) => {
      const result = await setMineOn(settings, fresh, stringParam(request, "paneId"), expectName, on)
      if (result === "gone") return reply.code(404).send({ error: "not_found" })
      if (result === "changed") return reply.code(409).send({ error: "changed" })
      return reply.code(204).send()
    })
  })

  // null goes back to the face picked from the name; expectName guards a reused pane.
  app.put("/api/agents/:paneId/avatar", async (request, reply) => {
    const expectName = stringField(request.body, "expectName")
    const avatar = isRecord(request.body) ? request.body.avatar : undefined
    if (expectName === null || (avatar !== null && !isAvatarChoice(avatar))) return reply.code(400).send({ error: "invalid_body" })
    const fresh = await poller.tick().catch(() => null)
    if (!fresh) return reply.code(502).send({ error: "engine_failed" })
    const agent = fresh.agents.find((candidate) => candidate.paneId === stringParam(request, "paneId"))
    if (!agent) return reply.code(404).send({ error: "not_found" })
    if (expectName.toLowerCase() !== agent.name.toLowerCase()) return reply.code(409).send({ error: "changed" })
    await settings.setAvatar(agent, avatar)
    return reply.code(204).send()
  })

  // Saves the model, the effort or both, and ends the idle agent's process; its next message resumes the session with them.
  // Never while a turn runs, so nothing in flight is cut off; nothing is typed into the agent.
  // model: left out keeps it. effort: left out keeps it, null goes back to the agent's default.
  app.put("/api/agents/:paneId/model", async (request, reply) => {
    const expectName = stringField(request.body, "expectName")
    if (expectName === null) return reply.code(400).send({ error: "invalid_body" })
    const body = isRecord(request.body) ? request.body : {}
    if (body.model === undefined && body.effort === undefined) return reply.code(400).send({ error: "bad_model" })
    return withFreshSnapshot(reply, async (fresh) => {
      const agent = fresh.agents.find((candidate) => candidate.paneId === stringParam(request, "paneId"))
      if (!agent) return reply.code(404).send({ error: "not_found" })
      if (expectName.toLowerCase() !== agent.name.toLowerCase()) return reply.code(409).send({ error: "changed" })
      if (fromLead(request) && settings.mine(agent)) return reply.code(403).send(MINE_BODY)
      const adapter = adapterFor(agent.agentType)
      if (!adapter?.models && !adapter?.efforts) return reply.code(422).send({ error: "unsupported_agent" })
      const model = body.model === undefined ? null : modelOption(agent.agentType, body.model)
      if (body.model !== undefined && !model) return reply.code(400).send({ error: "bad_model" })
      const effort = body.effort === undefined || body.effort === null ? null : effortOption(agent.agentType, body.effort)
      if (body.effort !== undefined && body.effort !== null && !effort) return reply.code(400).send({ error: "bad_effort" })
      if (!isIdle(agent) || switching.has(agent.paneId)) return reply.code(409).send({ error: "agent_busy" })
      // A saved old alias counts as the model that replaced it.
      const newModel = model !== null && modelOption(agent.agentType, settings.model(agent))?.id !== model.id ? model : null
      const newEffort = body.effort !== undefined && settings.effort(agent) !== (effort?.id ?? null)
      if (newModel === null && !newEffort) return reply.code(204).send()
      // Claimed before the first await, so no send slips in between the check and the stop.
      switching.add(agent.paneId)
      try {
        if (newModel !== null) await settings.setModel(agent, newModel.id)
        if (newEffort) await settings.setEffort(agent, effort?.id ?? null)
        await stopRun(agent.paneId)
      } finally {
        switching.delete(agent.paneId)
      }
      const parts = [...(newModel !== null ? [newModel.label] : []), ...(newEffort ? [effortText(effort?.label ?? null)] : [])]
      await addNote(agent, switchedNoteText(agent.name, parts.join(" and ")))
      return reply.code(204).send()
    })
  })
}
