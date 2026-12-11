import type { FastifyInstance } from "fastify"
import { isRecord } from "../../shared/guards.js"
import type { WithFreshSnapshot } from "../engine/freshGuard.js"
import type { Leftovers } from "./leftovers.js"

export interface LeftoverRouteDeps {
  leftovers: Leftovers
  withFreshSnapshot: WithFreshSnapshot
}

interface Target {
  pid: number
  startMs: number
}

const BODY_LIMIT = 16 * 1024
const MAX_TARGETS = 200

function target(value: unknown): Target | null {
  return isRecord(value) && Number.isInteger(value.pid) && Number.isInteger(value.startMs) && Number(value.pid) > 0 ? { pid: Number(value.pid), startMs: Number(value.startMs) } : null
}

function targets(body: unknown): Target[] | null {
  if (!isRecord(body) || !Array.isArray(body.processes) || body.processes.length > MAX_TARGETS) return null
  const all = body.processes.map(target)
  return all.every((entry) => entry !== null) ? all.filter((entry) => entry !== null) : null
}

// Stop and Keep decide on a fresh snapshot under the shared guard, and the process is rechecked (id and start time) before anything is killed.
export function registerLeftoverRoutes(app: FastifyInstance, deps: LeftoverRouteDeps): void {
  const { leftovers, withFreshSnapshot } = deps

  app.get("/api/leftovers", async () => ({ running: leftovers.running(), orphans: leftovers.orphans() }))

  app.post("/api/leftovers/keep", { bodyLimit: BODY_LIMIT }, async (request, reply) => {
    const one = target(request.body)
    if (one === null) return reply.code(400).send({ error: "bad_body" })
    return withFreshSnapshot(reply, async (fresh) => {
      const owner = leftovers.agentOf(one)
      // Still the same agent: its pane exists with the same name.
      if (owner === null || !fresh.agents.some((agent) => agent.paneId === owner.agentId && agent.name === owner.agentName)) return reply.code(409).send({ error: "changed" })
      return reply.send({ ok: await leftovers.keep(one) })
    })
  })

  app.post("/api/leftovers/stop", { bodyLimit: BODY_LIMIT }, async (request, reply) => {
    const one = target(request.body)
    if (one === null) return reply.code(400).send({ error: "bad_body" })
    // Only what Got6 tracks; any other process is refused.
    return withFreshSnapshot(reply, async () => (leftovers.agentOf(one) === null ? reply.code(404).send({ error: "not_tracked" }) : reply.send({ ok: await leftovers.stop(one) })))
  })

  app.post("/api/leftovers/orphans/stop", { bodyLimit: BODY_LIMIT }, async (request, reply) => {
    const picked = targets(request.body)
    if (picked === null) return reply.code(400).send({ error: "bad_body" })
    return withFreshSnapshot(reply, async () => reply.send({ stopped: await leftovers.stopOrphans(picked) }))
  })

  // Stop all: the client sends exactly what its confirm listed; untracked or changed processes are skipped.
  app.post("/api/leftovers/stop-all", { bodyLimit: BODY_LIMIT }, async (request, reply) => {
    const picked = targets(request.body)
    if (picked === null) return reply.code(400).send({ error: "bad_body" })
    return withFreshSnapshot(reply, async () => reply.send({ stopped: await leftovers.stopTracked(picked) }))
  })

  app.post("/api/leftovers/orphans/leave", { bodyLimit: BODY_LIMIT }, async (request, reply) => {
    const picked = targets(request.body)
    if (picked === null) return reply.code(400).send({ error: "bad_body" })
    await leftovers.leaveOrphans(picked)
    return reply.send({ ok: true })
  })
}
