import type { FastifyReply } from "fastify"
import type { EngineSnapshot } from "./engine.js"

// The one-at-a-time guard for anything that changes the engine or types into it.
export interface OneAtATime {
  busy(): boolean
  hold(): void
  release(): void
  // What holds it, when that helps the owner wait, e.g. "standup".
  reason?(): string | null
}

export function busyBody(guard: OneAtATime): { error: "busy"; reason?: string } {
  const reason = guard.reason?.() ?? null
  return reason === null ? { error: "busy" } : { error: "busy", reason }
}

export type WithFreshSnapshot = (reply: FastifyReply, change: (fresh: EngineSnapshot) => Promise<FastifyReply>) => Promise<FastifyReply>

// The guard is claimed before the fresh tick, so nothing else changes the engine between the decision and the change.
// Ids may be reused, so every decision is on fresh data, never a 2 s old poll.
export function freshUnderGuard(guard: OneAtATime, poller: { tick(): Promise<EngineSnapshot | null> }): WithFreshSnapshot {
  return async (reply, change) => {
    if (guard.busy()) return reply.code(409).send(busyBody(guard))
    guard.hold()
    try {
      const fresh = await poller.tick().catch(() => null)
      if (!fresh) return reply.code(502).send({ error: "engine_failed" })
      return await change(fresh)
    } finally {
      guard.release()
    }
  }
}

export type Guarded<T> = { ok: true; value: T } | { ok: false; error: "busy" | "engine_failed" }
export type RunFresh = <T>(change: (fresh: EngineSnapshot) => Promise<T>) => Promise<Guarded<T>>

// The same rule for callers without an HTTP reply, such as the lead's tools.
export function runFreshUnderGuard(guard: OneAtATime, poller: { tick(): Promise<EngineSnapshot | null> }): RunFresh {
  return async (change) => {
    if (guard.busy()) return { ok: false, error: "busy" }
    guard.hold()
    try {
      const fresh = await poller.tick().catch(() => null)
      if (!fresh) return { ok: false, error: "engine_failed" }
      return { ok: true, value: await change(fresh) }
    } finally {
      guard.release()
    }
  }
}
