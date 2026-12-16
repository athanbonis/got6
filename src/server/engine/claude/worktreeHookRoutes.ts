import type { FastifyInstance } from "fastify"
import { isRecord } from "../../../shared/guards.js"
import type { DeferredWorktrees } from "../../worktrees/deferredWorktree.js"
import { hasHookToken } from "../../core/tokens.js"
import type { GuardAction } from "../../worktrees/writeGuard.js"
import { rememberRefusal } from "./refusals.js"

export const GUARD_HOOK_ROUTE = "/api/hook/guard"
export const WORKTREE_HOOK_ROUTE = "/api/hook/worktree"
const MAX_TEXT = 100_000
// The guard hook sends at most 50 000 characters of a call; this leaves room for any of them being 4-byte UTF-8.
const BODY_LIMIT = 1024 * 1024

function boundedString(value: unknown): value is string {
  return typeof value === "string" && value !== "" && value.length <= MAX_TEXT
}

// A path or command too long to check is still a call: it is judged as oversized, never dropped.
function oversized(value: unknown): boolean {
  return typeof value === "string" && value.length > MAX_TEXT
}

export function parseGuardAction(value: unknown): GuardAction | null {
  if (!isRecord(value)) return null
  if (value.kind === "oversized" && (value.tool === "edit" || value.tool === "command")) return { kind: "oversized", tool: value.tool }
  if (value.kind === "edit") return oversized(value.path) ? { kind: "oversized", tool: "edit" } : boundedString(value.path) ? { kind: "edit", path: value.path } : null
  if (value.kind !== "command" || (value.shell !== "bash" && value.shell !== "powershell")) return null
  if (oversized(value.command)) return { kind: "oversized", tool: "command" }
  return boundedString(value.command) ? { kind: "command", shell: value.shell, command: value.command } : null
}

// What the guard and enter hooks report. Only agents that start in the main checkout are affected; anything else gets nothing.
export function registerWorktreeHookRoutes(app: FastifyInstance, deps: { hookToken: string; deferred: DeferredWorktrees }): void {
  const { deferred } = deps

  app.post(GUARD_HOOK_ROUTE, { bodyLimit: BODY_LIMIT }, async (request, reply) => {
    if (!hasHookToken(request, deps.hookToken)) return reply.code(403).send({ error: "forbidden" })
    const body = isRecord(request.body) ? request.body : {}
    const action = parseGuardAction(body.action)
    if (!boundedString(body.paneId) || !boundedString(body.cwd) || action === null) return reply.code(400).send({ error: "invalid_body" })
    const deny = await deferred.guard(body.paneId, body.cwd, action).catch(() => null)
    if (deny === null) return reply.code(204).send()
    rememberRefusal(deny, "got6")
    return { deny }
  })

  app.post(WORKTREE_HOOK_ROUTE, { bodyLimit: BODY_LIMIT }, async (request, reply) => {
    if (!hasHookToken(request, deps.hookToken)) return reply.code(403).send({ error: "forbidden" })
    const body = isRecord(request.body) ? request.body : {}
    if (!boundedString(body.paneId) || !boundedString(body.cwd)) return reply.code(400).send({ error: "invalid_body" })
    const context = await deferred.enter(body.paneId, body.cwd).catch(() => null)
    return context === null ? reply.code(204).send() : { context }
  })
}
