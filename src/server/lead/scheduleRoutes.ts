import type { FastifyInstance } from "fastify"
import { isRecord } from "../../shared/guards.js"
import { MAX_MESSAGE, MAX_NAME } from "../../shared/schedule.js"
import { stringParam } from "../core/requestParams.js"
import type { Scheduler } from "./scheduler.js"

// Scheduler routes. Input is checked in the scheduler (shared/schedule.ts), never trusted from the page.

const BODY_LIMIT = 2 * (MAX_MESSAGE + MAX_NAME) + 2048
const SMALL_BODY = 1024

export interface ScheduleRouteDeps {
  scheduler: Scheduler
}

export function registerScheduleRoutes(app: FastifyInstance, deps: ScheduleRouteDeps): void {
  const { scheduler } = deps

  app.get("/api/schedule", async () => scheduler.view())

  app.post("/api/schedule/jobs", { bodyLimit: BODY_LIMIT }, async (request, reply) => {
    const created = scheduler.create(request.body, "owner")
    return created.ok ? reply.code(201).send({ job: created.job }) : reply.code(400).send({ error: "invalid_body", message: created.error })
  })

  app.put("/api/schedule/jobs/:id/paused", { bodyLimit: SMALL_BODY }, async (request, reply) => {
    const paused = isRecord(request.body) ? request.body.paused : undefined
    if (typeof paused !== "boolean") return reply.code(400).send({ error: "invalid_body" })
    return scheduler.setPaused(stringParam(request, "id"), paused).ok ? reply.code(204).send() : reply.code(404).send({ error: "not_found" })
  })

  app.delete("/api/schedule/jobs/:id", async (request, reply) => (scheduler.remove(stringParam(request, "id")).ok ? reply.code(204).send() : reply.code(404).send({ error: "not_found" })))

  // Sends the job's message now; the job's schedule is unchanged (a one-time job is done).
  app.post("/api/schedule/jobs/:id/run", async (request, reply) => {
    const ran = await scheduler.runNow(stringParam(request, "id"))
    if (!ran.ok) return reply.code(404).send({ error: "not_found" })
    return ran.result.ok ? reply.code(200).send({ sent: true }) : reply.code(409).send({ error: ran.result.reason })
  })

  // The missed-runs notice: Run or Skip one job, or all.
  app.post("/api/schedule/missed", { bodyLimit: SMALL_BODY }, async (request, reply) => {
    const body = isRecord(request.body) ? request.body : {}
    const id = body.id
    const answer = body.answer
    if (typeof id !== "string" || id === "" || (answer !== "run" && answer !== "skip")) return reply.code(400).send({ error: "invalid_body" })
    return (await scheduler.answerMissed(id, answer)).ok ? reply.code(204).send() : reply.code(404).send({ error: "not_found" })
  })
}
