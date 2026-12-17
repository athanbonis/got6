import type { FastifyInstance, FastifyRequest } from "fastify"
import { isRecord } from "../../shared/guards.js"
import type { PermissionEndpoint } from "./permissionHost.js"
import { handleMcpMessage, PERMISSION_MCP_ROUTE, type McpTool } from "./permissionMcp.js"
import { PERMISSION_MCP_TOOL } from "../engine/toolNames.js"
import { parseDecision, type PermissionRequests } from "./permissions.js"
import { fromLead } from "../core/leadHeader.js"
import type { EngineSpace } from "../engine/engine.js"
import type { WithFreshSnapshot } from "../engine/freshGuard.js"

// A tool call's input can carry a whole file.
const MCP_BODY_LIMIT = 8 * 1024 * 1024
const ANSWER_BODY_LIMIT = 1024
const REQUEST_ID = /^[a-f0-9]{32}$/

export interface PermissionRouteDeps {
  endpoint: PermissionEndpoint
  requests: PermissionRequests
}

// "Don't ask again": the card's rule is saved for the space its agent is in, found on a fresh snapshot.
export interface AllowRuleSaver {
  withFreshSnapshot: WithFreshSnapshot
  save(space: EngineSpace, rule: string): Promise<void>
}

// More tools for the agent a run's token belongs to (the worktree tool for an agent in a plain space folder); none when not given.
export type McpToolsFor = (paneId: string) => McpTool[]

// Never listed for such a run, so never called; refuses if it ever is.
const noPromptTool = async (): Promise<string> => "Not available."

const callKey = (token: string, id: string | number): string => `${token}\n${typeof id}:${id}`

function bearerToken(request: FastifyRequest): string | null {
  const header = request.headers.authorization
  if (typeof header !== "string" || !header.startsWith("Bearer ")) return null
  const token = header.slice("Bearer ".length).trim()
  return token === "" ? null : token
}

// The agents' MCP endpoint (its own token per run, not the session cookie) and the page's Allow / Deny.
export function registerPermissionRoutes(app: FastifyInstance, deps: PermissionRouteDeps, toolsFor?: McpToolsFor, rules?: AllowRuleSaver): void {
  const { endpoint, requests } = deps
  // Calls in flight, by run token and request id, so a cancel from the agent reaches the call it names.
  const inFlight = new Map<string, AbortController>()

  app.post(PERMISSION_MCP_ROUTE, { bodyLimit: MCP_BODY_LIMIT }, async (request, reply) => {
    // An agent sends no Origin; a browser always does on a POST.
    if (request.headers.origin !== undefined) return reply.code(403).send({ error: "forbidden" })
    const token = bearerToken(request)
    const call = token === null ? null : endpoint.find(token)
    // The pane comes from the token, never from the request, so an agent can only ask for itself.
    const paneId = token === null ? null : (endpoint.paneOf?.(token) ?? null)
    // 403, not 401: a 401 would send the agent looking for an OAuth sign-in. A run without a prompt tool still gets the other tools.
    if (call === null && paneId === null) return reply.code(403).send({ error: "forbidden" })
    const more = paneId === null || toolsFor === undefined ? [] : toolsFor(paneId)
    const body: unknown = request.body
    // The agent gave up on a call (a time-out on its side): that call is cancelled.
    if (token !== null && isRecord(body) && body.method === "notifications/cancelled" && isRecord(body.params)) {
      const id = body.params.requestId
      if (typeof id === "string" || typeof id === "number") inFlight.get(callKey(token, id))?.abort()
    }
    // Aborted when the connection ends before the answer was sent: the agent stopped waiting, or was stopped.
    const controller = new AbortController()
    const key = token !== null && isRecord(body) && (typeof body.id === "string" || typeof body.id === "number") ? callKey(token, body.id) : null
    if (key !== null) inFlight.set(key, controller)
    const gone = (): void => {
      if (!reply.raw.writableFinished) controller.abort()
    }
    reply.raw.once("close", gone)
    try {
      const out = await handleMcpMessage(body, call === null ? null : PERMISSION_MCP_TOOL, call ?? noPromptTool, more, controller.signal, () => token !== null && paneId !== null && endpoint.paneOf?.(token) === paneId)
      if (out.status === 202) return reply.code(202).send()
      return reply.code(out.status).type("application/json").send(out.body)
    } finally {
      if (key !== null && inFlight.get(key) === controller) inFlight.delete(key)
    }
  })

  // No server-to-agent stream: the transport lets a server refuse it.
  app.get(PERMISSION_MCP_ROUTE, async (_request, reply) => reply.code(405).send({ error: "method_not_allowed" }))

  // Behind the session gate like every page route. One answer per request id, while it waits.
  // Only the owner's page answers: never the lead's in-process calls, a run token or the hook token.
  app.post("/api/permissions/:id", { bodyLimit: ANSWER_BODY_LIMIT }, async (request, reply) => {
    if (fromLead(request)) return reply.code(403).send({ error: "forbidden" })
    const id = isRecord(request.params) && typeof request.params.id === "string" ? request.params.id : ""
    const decision = parseDecision(request.body)
    if (!REQUEST_ID.test(id) || decision === null) return reply.code(400).send({ error: "bad_request" })
    if (decision === "always") {
      const waiting = requests.pending().find((pending) => pending.id === id)
      if (waiting === undefined) return reply.code(404).send({ error: "not_found" })
      const rule = waiting.rule
      // Only the rule the card showed, and only where one was offered: a risky call is Allow once only.
      if (rule === undefined || rules === undefined) return reply.code(400).send({ error: "no_rule" })
      return rules.withFreshSnapshot(reply, async (fresh) => {
        const agent = fresh.agents.find((candidate) => candidate.paneId === waiting.paneId)
        const space = agent === undefined ? undefined : fresh.spaces.find((candidate) => candidate.id === agent.workspaceId)
        if (space === undefined) return reply.code(404).send({ error: "not_found" })
        try {
          await rules.save(space, rule)
        } catch {
          return reply.code(500).send({ error: "save_failed" })
        }
        if (!requests.answer(id, "allow")) return reply.code(404).send({ error: "not_found" })
        return reply.send({ ok: true })
      })
    }
    if (!requests.answer(id, decision)) return reply.code(404).send({ error: "not_found" })
    return { ok: true }
  })
}
