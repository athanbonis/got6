import type { FastifyInstance } from "fastify"
import { isRecord } from "../../../shared/guards.js"
import { QUEUE_REFUSED, type CommandQueue } from "../../gates/commandQueue.js"
import { heavySegment } from "../../gates/heavyCommand.js"
import { leadChoreRefusal } from "../../lead/leadChore.js"
import { hasHookToken } from "../../core/tokens.js"
import { rememberRefusal } from "./refusals.js"

export const QUEUE_HOOK_ROUTE = "/api/hook/queue"
export const QUEUE_CANCEL_ROUTE = "/api/agents/:paneId/queue/cancel"
const MAX_COMMAND = 100_000
const MAX_ID = 200

function id(value: unknown): value is string {
  return typeof value === "string" && value !== "" && value.length <= MAX_ID
}

// The owner cancels an agent's waiting command from its card; the agent is told it was refused.
export function registerQueueCancelRoute(app: FastifyInstance, deps: { queue: CommandQueue }): void {
  app.post(QUEUE_CANCEL_ROUTE, async (request) => {
    const paneId = isRecord(request.params) ? request.params.paneId : undefined
    return { cancelled: id(paneId) && deps.queue.cancel(paneId) }
  })
}

// The Lead desk's lead, when the Settings switch keeps chores off its shell: its foreground chores are refused here.
export interface LeadChoreGuard {
  isDeskLead(paneId: string): boolean
  on(): boolean
}

// What the queue hook asks. Anything unclear, light or switched off answers 204: the command runs.
// acquire waits (up to the queue's limit) for a slot; a refusal is { deny }. release gives the slot back.
export function registerQueueHookRoutes(app: FastifyInstance, deps: { hookToken: string; queue: CommandQueue; enabled: () => boolean; lead?: LeadChoreGuard }): void {
  app.post(QUEUE_HOOK_ROUTE, { bodyLimit: 1024 * 1024 }, async (request, reply) => {
    if (!hasHookToken(request, deps.hookToken)) return reply.code(403).send({ error: "forbidden" })
    const body = isRecord(request.body) ? request.body : {}
    const { event, paneId, callId, command } = body
    if ((event !== "acquire" && event !== "release") || !id(paneId) || !id(callId)) return reply.code(400).send({ error: "invalid_body" })
    if (event === "release") {
      deps.queue.release(paneId, callId)
      return reply.code(204).send()
    }
    if (typeof command === "string" && command.length <= MAX_COMMAND && deps.lead?.on() === true && deps.lead.isDeskLead(paneId)) {
      const deny = leadChoreRefusal(command, body.runInBackground === true)
      if (deny !== null) return { deny }
    }
    if (!deps.enabled() || typeof command !== "string" || command.length > MAX_COMMAND) return reply.code(204).send()
    const label = heavySegment(command)
    if (label === null) return reply.code(204).send()
    // The hook went away (agent stopped, hook timed out) before it was answered: nothing is left behind.
    const gone = (): void => {
      if (!reply.raw.writableFinished) deps.queue.release(paneId, callId)
    }
    reply.raw.once("close", gone)
    const result = await deps.queue.acquire({ paneId, callId, label })
    reply.raw.off("close", gone)
    if (result.granted) return reply.code(204).send()
    const deny = QUEUE_REFUSED[result.reason]
    rememberRefusal(deny, result.reason === "cancelled" ? "owner" : "got6")
    return { deny }
  })
}
