import type { FastifyInstance, FastifyRequest } from "fastify"
import { isRecord } from "../../shared/guards.js"
import { cleanTabId, TAB_HEADER } from "../../shared/presence.js"
import type { Presence, PresenceClient } from "../core/presence.js"

export const PRESENCE_ROUTE = "/api/presence"
const SMALL_BODY = 1024
const MAX_PANE_ID = 200

// The page behind a request: its owner and device name from the gate, its tab id from the page's header. Null without one.
export function presenceClient(request: FastifyRequest, ownerOf: (request: FastifyRequest) => { owner: string; device: string }): PresenceClient | null {
  const raw = request.headers[TAB_HEADER]
  const tab = cleanTabId(Array.isArray(raw) ? raw[0] : raw)
  return tab === null ? null : { ...ownerOf(request), tab }
}

// Every allowed call marks its page in use; POST /api/presence says what it types to.
export function registerPresenceRoutes(app: FastifyInstance, deps: { presence: Presence; clientOf: (request: FastifyRequest) => PresenceClient | null }): void {
  const { presence, clientOf } = deps
  // After the gate (onRequest), so the device is known; only calls it let through.
  app.addHook("preHandler", async (request) => {
    const client = clientOf(request)
    if (client !== null) presence.touch(client)
  })
  // A sent message ends that page's typing, even if its own "stopped" call never comes.
  app.addHook("onResponse", async (request, reply) => {
    if (request.method !== "POST" || request.routeOptions.url !== "/api/messages" || reply.statusCode >= 400) return
    const client = clientOf(request)
    if (client !== null) presence.typing(client, null)
  })
  app.post(PRESENCE_ROUTE, { bodyLimit: SMALL_BODY }, async (request, reply) => {
    const client = clientOf(request)
    if (client === null) return reply.code(400).send({ error: "no_tab" })
    const typing = isRecord(request.body) ? request.body.typing : undefined
    if (typing !== null && (typeof typing !== "string" || typing === "" || typing.length > MAX_PANE_ID)) return reply.code(400).send({ error: "bad_body" })
    presence.typing(client, typing)
    return reply.code(204).send()
  })
}
