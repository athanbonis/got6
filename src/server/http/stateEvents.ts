import type { FastifyInstance, FastifyRequest } from "fastify"
import type { ServerResponse } from "node:http"
import { EVENTS_ROUTE } from "../../shared/liveEvents.js"
import { PRESENCE_ROUTE } from "./presenceRoutes.js"

// Live updates: GET /api/events tells open pages that /api/state changed, so they fetch it at once instead of waiting
// for the next poll. It carries only a version number, never state.

export { EVENTS_ROUTE }
// The desk and all devices together each have this many, so devices never use up the desk's.
export const MAX_STREAMS = 20
// Open streams of one device.
export const MAX_DEVICE_STREAMS = 5
export const HEARTBEAT_MS = 25_000
// Changes this close together go out as one event.
export const COALESCE_MS = 50
// The owner key of streams opened by the desk itself (not a paired device).
export const DESK_OWNER = "desk"
// How long a browser waits before it reconnects a dropped stream.
const RETRY_MS = 3000

export interface StateEventsOptions {
  maxStreams?: number
  maxDeviceStreams?: number
  heartbeatMs?: number
  coalesceMs?: number
}

export interface StateEvents {
  // Something /api/state shows may have changed. Cheap: bursts go out as one event.
  changed(): void
  version(): number
  // Open streams, for tests and the log.
  open(): { id: number; owner: string }[]
  // Ends every stream of this owner (a device id, or DESK_OWNER); returns how many.
  closeOwner(owner: string): number
  closeAll(): void
}

interface Stream {
  id: number
  owner: string
  res: ServerResponse
}

// One true per new key: the first key, then each one that differs from the last.
export function createChangeCheck(): (key: string) => boolean {
  let last: string | null = null
  return (key) => {
    if (key === last) return false
    last = key
    return true
  }
}

// A request that may change state: any non-GET call to an /api/ route that succeeded.
// Presence calls tell the stream themselves, only when what pages show changed.
export function changesState(method: string, route: string | undefined, status: number): boolean {
  return method !== "GET" && method !== "HEAD" && method !== "OPTIONS" && route !== undefined && route.startsWith("/api/") && route !== PRESENCE_ROUTE && status < 400
}

export function eventText(version: number): string {
  return `event: changed\ndata: ${version}\n\n`
}

export function createStateEvents(options: StateEventsOptions = {}): StateEvents & { register(app: FastifyInstance, ownerOf: (request: FastifyRequest) => string, allowed?: (owner: string) => boolean): void } {
  const maxStreams = options.maxStreams ?? MAX_STREAMS
  const maxDeviceStreams = options.maxDeviceStreams ?? MAX_DEVICE_STREAMS
  const heartbeatMs = options.heartbeatMs ?? HEARTBEAT_MS
  const coalesceMs = options.coalesceMs ?? COALESCE_MS
  const streams = new Map<number, Stream>()
  // Whether an owner may still listen: a device's sign-in can run out while its stream is open.
  let mayListen: (owner: string) => boolean = () => true
  let nextId = 1
  let version = 1
  let pending: ReturnType<typeof setTimeout> | null = null
  let heartbeat: ReturnType<typeof setInterval> | null = null

  const write = (stream: Stream, text: string): void => {
    if (!stream.res.writableEnded) stream.res.write(text)
  }
  const drop = (id: number): void => {
    const stream = streams.get(id)
    if (!stream) return
    streams.delete(id)
    if (!stream.res.writableEnded) stream.res.end()
    if (streams.size === 0 && heartbeat !== null) {
      clearInterval(heartbeat)
      heartbeat = null
    }
  }
  const writeAll = (text: string): void => {
    for (const stream of [...streams.values()]) {
      if (mayListen(stream.owner)) write(stream, text)
      else drop(stream.id)
    }
  }
  const full = (owner: string): boolean => {
    const owners = [...streams.values()].map((stream) => stream.owner)
    if (owner === DESK_OWNER) return owners.filter((one) => one === DESK_OWNER).length >= maxStreams
    return owners.filter((one) => one !== DESK_OWNER).length >= maxStreams || owners.filter((one) => one === owner).length >= maxDeviceStreams
  }
  const send = (): void => {
    pending = null
    version += 1
    writeAll(eventText(version))
  }

  const events: StateEvents = {
    changed() {
      if (pending === null) pending = setTimeout(send, coalesceMs)
    },
    version: () => version,
    open: () => [...streams.values()].map(({ id, owner }) => ({ id, owner })),
    closeOwner(owner) {
      const ids = [...streams.values()].filter((stream) => stream.owner === owner).map((stream) => stream.id)
      for (const id of ids) drop(id)
      return ids.length
    },
    closeAll() {
      for (const id of [...streams.keys()]) drop(id)
      if (pending !== null) clearTimeout(pending)
      pending = null
    },
  }

  return {
    ...events,
    register(app, ownerOf, allowed) {
      if (allowed) mayListen = allowed
      // Before the server stops taking connections: an open stream would hold close() up.
      app.addHook("preClose", async () => events.closeAll())
      app.addHook("onResponse", async (request, reply) => {
        if (changesState(request.method, request.routeOptions.url, reply.statusCode)) events.changed()
      })
      app.get(EVENTS_ROUTE, async (request, reply) => {
        const owner = ownerOf(request)
        if (full(owner)) return reply.code(503).send({ error: "too_many_streams" })
        reply.hijack()
        const res = reply.raw
        res.writeHead(200, { "content-type": "text/event-stream; charset=utf-8", "cache-control": "no-store", connection: "keep-alive", "x-content-type-options": "nosniff" })
        const stream: Stream = { id: nextId++, owner, res }
        streams.set(stream.id, stream)
        // The current version at once: a page that reconnects fetches what it missed.
        res.write(`retry: ${RETRY_MS}\n\n${eventText(version)}`)
        if (heartbeat === null) heartbeat = setInterval(() => writeAll(": ping\n\n"), heartbeatMs)
        request.raw.on("close", () => drop(stream.id))
      })
    },
  }
}
