import type { FastifyInstance } from "fastify"
import { isRecord } from "../../../shared/guards.js"
import { parseCompactBody, type CompactHook } from "./compactHook.js"
import { hasHookToken } from "../../core/tokens.js"

export const COMPACT_HOOK_ROUTE = "/api/hook/compact"

// What the compact hook reports. A failure answers nothing, so a compaction is never held up.
export function registerCompactHookRoutes(app: FastifyInstance, deps: { hookToken: string; compact: CompactHook }): void {
  app.post(COMPACT_HOOK_ROUTE, { bodyLimit: 1024 * 1024 }, async (request, reply) => {
    if (!hasHookToken(request, deps.hookToken)) return reply.code(403).send({ error: "forbidden" })
    const body = parseCompactBody(isRecord(request.body) ? request.body : null)
    if (body === null) return reply.code(400).send({ error: "invalid_body" })
    const text = await deps.compact.handle(body).catch(() => null)
    return text === null ? reply.code(204).send() : { text }
  })
}
