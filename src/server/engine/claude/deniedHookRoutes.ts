import type { FastifyInstance } from "fastify"
import { isRecord } from "../../../shared/guards.js"
import type { Engine } from "../engine.js"
import type { RunFresh } from "../freshGuard.js"
import type { PermissionAsk } from "../headless.js"
import { hasHookToken } from "../../core/tokens.js"
import { parseClaudePermission } from "./claudeHeadless.js"
import { rememberAutoAnswer } from "./refusals.js"

export const DENIED_HOOK_ROUTE = "/api/hook/denied"
const PRODUCT = "Claude Code"
const MAX_REASON = 1000
const MAX_ID = 200
// The shared guard may be held for a moment by another change: a few short tries before the Allow is given up.
const GUARD_TRIES = 8
const GUARD_WAIT_MS = 250

export interface DeniedBody {
  paneId: string
  toolUseId: string
  ask: PermissionAsk
}

export function parseDeniedBody(value: unknown): DeniedBody | null {
  if (!isRecord(value)) return null
  const { paneId, toolName, toolInput, toolUseId, reason } = value
  if (typeof paneId !== "string" || paneId === "" || paneId.length > MAX_ID) return null
  if (typeof toolUseId !== "string" || toolUseId.length > MAX_ID) return null
  const ask = parseClaudePermission({ tool_name: toolName, input: toolInput })
  if (ask === null) return null
  const why = typeof reason === "string" ? reason.trim() : ""
  return { paneId, toolUseId, ask: { ...ask, blocked: { by: PRODUCT, reason: why.length > MAX_REASON ? `${why.slice(0, MAX_REASON)}…` : why } } }
}

export interface DeniedHookDeps {
  hookToken: string
  engine: Pick<Engine, "askBlocked" | "allowOnce">
  runFresh: RunFresh
  wait?: (ms: number) => Promise<void>
}

// What the PermissionDenied hook reports: Auto mode blocked a call. The owner answers on a card; retry is true only when
// the owner allowed it and that same run took the one-time allow. Never allowed without the owner.
export function registerDeniedHookRoutes(app: FastifyInstance, deps: DeniedHookDeps): void {
  const wait = deps.wait ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)))
  app.post(DENIED_HOOK_ROUTE, { bodyLimit: 1024 * 1024 }, async (request, reply) => {
    if (!hasHookToken(request, deps.hookToken)) return reply.code(403).send({ error: "forbidden" })
    const body = parseDeniedBody(request.body)
    if (body === null) return reply.code(400).send({ error: "invalid_body" })
    const { paneId, toolUseId, ask } = body
    const answer = deps.engine.askBlocked ? await deps.engine.askBlocked(paneId, ask).catch(() => null) : null
    if (answer === null) return { retry: false }
    if (!answer.allow) {
      if (answer.by === "owner" || answer.by === "timeout") rememberAutoAnswer(toolUseId, answer.by)
      return { retry: false }
    }
    // Decided on a fresh snapshot under the shared guard: still the same agent and run, and written once.
    for (let attempt = 1; attempt <= GUARD_TRIES; attempt++) {
      const done = await deps.runFresh(async (fresh) => fresh.agents.some((agent) => agent.paneId === paneId) && deps.engine.allowOnce?.(paneId, answer.run, ask) === true)
      if (done.ok) {
        if (done.value) rememberAutoAnswer(toolUseId, "allowed")
        return { retry: done.value }
      }
      if (done.error !== "busy") break
      await wait(GUARD_WAIT_MS)
    }
    return { retry: false }
  })
}
