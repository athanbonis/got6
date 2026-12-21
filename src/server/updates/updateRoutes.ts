import type { FastifyInstance } from "fastify"
import { fromLead } from "../core/leadHeader.js"
import { hasHookToken } from "../core/tokens.js"
import { isRecord } from "../../shared/guards.js"
import { RESTART_WAIT_MS, type RestartAsk, type RestartOutcome, type SelfUpdate } from "./selfUpdate.js"

// `got6 restart`: hook token, like `got6 open`. Waits until every other agent and helper is free (up to RESTART_WAIT_MS),
// so the answer can take minutes. Never from a phone: it is a token route (http/sessionGate.ts).
export const RESTART_REQUEST_ROUTE = "/api/restart-request"

// The ask in a request body: force only when exactly true, except only a pane id.
export function restartAskOf(body: unknown, waitMs = RESTART_WAIT_MS): RestartAsk {
  const input = isRecord(body) ? body : {}
  const except = typeof input.except === "string" && input.except !== "" && input.except.length <= 200 ? input.except : null
  return { except, force: input.force === true, waitMs }
}

export function restartStatus(outcome: RestartOutcome): number {
  return outcome.ok ? 200 : outcome.error === "busy" ? 409 : outcome.error === "updating" ? 409 : 501
}

// Always there, so the phone deny-list names a real route; without updates it answers not_supported.
export function registerRestartRoute(app: FastifyInstance, updates: SelfUpdate | null, hookToken: string, waitMs = RESTART_WAIT_MS): void {
  app.post(RESTART_REQUEST_ROUTE, async (request, reply) => {
    if (!hasHookToken(request, hookToken)) return reply.code(403).send({ error: "forbidden" })
    const outcome: RestartOutcome = updates === null ? { ok: false, error: "not_supported" } : await updates.restartWhenIdle(restartAskOf(request.body, waitMs))
    return reply.code(restartStatus(outcome)).send(outcome)
  })
}

const STATUS = { not_supported: 409, none: 409, busy: 409 } as const

// The update notice's buttons. The owner's alone: never the lead's own calls.
export function registerUpdateRoutes(app: FastifyInstance, updates: SelfUpdate): void {
  app.get("/api/update", async () => updates.view())

  app.post("/api/update", async (request, reply) => {
    if (fromLead(request)) return reply.code(403).send({ error: "forbidden" })
    const result = updates.schedule()
    if (result !== "ok") return reply.code(STATUS[result]).send({ error: result })
    return reply.send(updates.view())
  })

  // The Check for updates button: checks now, or returns the last result inside a minute.
  app.post("/api/update/check", async (request, reply) => {
    if (fromLead(request)) return reply.code(403).send({ error: "forbidden" })
    const { view, error } = await updates.checkFresh()
    if (error !== null) return reply.code(502).send({ error: "check_failed", message: error })
    return reply.send(view)
  })

  app.post("/api/update/cancel", async (request, reply) => {
    if (fromLead(request)) return reply.code(403).send({ error: "forbidden" })
    if (!updates.cancel()) return reply.code(409).send({ error: "nothing_to_cancel" })
    return reply.send(updates.view())
  })
}
