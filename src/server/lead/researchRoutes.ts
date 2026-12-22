import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify"
import { isRecord } from "../../shared/guards.js"
import { parseBudget, type ResearchModelChoice, type ResearchSetting, type ResearchState } from "../../shared/research.js"
import { fromLead } from "../core/leadHeader.js"
import { stringParam } from "../core/requestParams.js"
import type { LeadResearch } from "./leadResearch.js"

// Research first over HTTP: the runs and the switch for the page, the owner's taps. Owner only (never the lead's tools).
// The runs are the lead's own cards, so a Lead only device has them too (deviceGate.ts); the default cap stays Full access.

export interface ResearchRouteDeps {
  research: () => LeadResearch | null
  // Where a builder would run with the Got6 preset: its kind's research models, and whether it is the kind's own login.
  home: () => { models: ResearchModelChoice[]; login: boolean }
  // What each preset does about research, by preset id.
  presets: () => Record<string, ResearchSetting>
  // A Lead only device: told no file paths or preset settings.
  leadOnly?: (request: FastifyRequest) => boolean
}

const BODY_LIMIT = 4 * 1024
const OFF: ResearchState = { runs: [], armed: null, budget: { usd: 1, minutes: 10, model: null }, models: [], login: false, presets: {} }

export function registerResearchRoutes(app: FastifyInstance, deps: ResearchRouteDeps): void {
  app.get("/api/research", async (request): Promise<ResearchState & { on: boolean }> => {
    const research = deps.research()
    if (research === null) return { ...OFF, on: false }
    const home = deps.home()
    const budget = research.budget()
    // The default model is the kind's own first research model.
    const filled = budget.model === null && home.models[0] !== undefined ? { ...budget, model: home.models[0].id } : budget
    const state = { runs: research.views(), armed: research.armed(), budget: filled, models: home.models, login: home.login, presets: deps.presets(), on: true }
    return deps.leadOnly?.(request) === true ? { ...state, runs: state.runs.map((run) => ({ ...run, notes: null })), presets: {}, limited: true } : state
  })

  // The switch for the next task: {budget} turns it on with that cap, {budget: null} off.
  app.post("/api/research/arm", { bodyLimit: BODY_LIMIT }, async (request, reply) => {
    if (fromLead(request)) return reply.code(403).send({ error: "forbidden" })
    const research = deps.research()
    if (research === null) return reply.code(404).send({ error: "off" })
    const body = isRecord(request.body) ? request.body : {}
    const budget = body.budget === null ? null : parseBudget(body.budget)
    if (body.budget !== null && budget === null) return reply.code(400).send({ error: "bad_value" })
    await research.arm(budget)
    return reply.send({ ok: true })
  })

  // "Make this the default": {budget}.
  app.put("/api/research/default", { bodyLimit: BODY_LIMIT }, async (request, reply) => {
    if (fromLead(request)) return reply.code(403).send({ error: "forbidden" })
    const research = deps.research()
    if (research === null) return reply.code(404).send({ error: "off" })
    const budget = parseBudget(isRecord(request.body) ? request.body.budget : null)
    if (budget === null) return reply.code(400).send({ error: "bad_value" })
    await research.setDefault(budget)
    return reply.send({ ok: true })
  })

  const tap = (action: (research: LeadResearch, id: string, body: Record<string, unknown>) => ReturnType<LeadResearch["more"]>) =>
    async (request: FastifyRequest, reply: FastifyReply) => {
      if (fromLead(request)) return reply.code(403).send({ error: "forbidden" })
      const research = deps.research()
      if (research === null) return reply.code(404).send({ error: "off" })
      const outcome = await action(research, stringParam(request, "id"), isRecord(request.body) ? request.body : {})
      if (outcome.ok) return reply.send({ ok: true })
      const code = outcome.error === "not_found" ? 404 : outcome.error === "changed" ? 409 : 502
      return reply.code(code).send({ error: outcome.error, ...(outcome.text === undefined ? {} : { text: outcome.text }) })
    }

  // The lead's ask: {choice: "research" | "build"}.
  app.post(
    "/api/research/:id/choice",
    { bodyLimit: BODY_LIMIT },
    tap(async (research, id, body) => (body.choice === "research" || body.choice === "build" ? research.choose(id, body.choice) : { ok: false, error: "changed" })),
  )
  app.post("/api/research/:id/stop", { bodyLimit: BODY_LIMIT }, tap((research, id) => research.stopNow(id)))
  app.post("/api/research/:id/more", { bodyLimit: BODY_LIMIT }, tap((research, id) => research.more(id)))
}
