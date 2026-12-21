import type { FastifyError, FastifyInstance, FastifyReply, FastifyRequest } from "fastify"
import { isRecord } from "../../shared/guards.js"
import { isProviderId } from "../engine/claude/claudeProviders.js"
import type { WithFreshSnapshot } from "../engine/freshGuard.js"
import { fromLead } from "../core/leadHeader.js"
import { probeText, type ProbeFetch } from "./providerProbe.js"
import type { ProvidersStore } from "./providersStore.js"
import type { LiveModel } from "../engine/claude/openRouterModels.js"
import { stringParam } from "../core/requestParams.js"
import type { StartRouteDeps } from "../spaces/startRoutes.js"

export interface ProviderRouteDeps {
  store: ProvidersStore
  // Whether the agent kind can run against an API provider.
  supports: (kind: string) => boolean
  // The kinds that can, for the pages to know where to offer a provider.
  kinds: readonly string[]
  withFreshSnapshot: WithFreshSnapshot
  // What the Test button asks with; a fake in tests.
  fetch?: ProbeFetch
  now?: () => number
}

export const LIVE_KEEP_MS = 60 * 60 * 1000

const BODY_LIMIT = 2048
// A pasted key is up to 4096 characters.
const KEY_BODY_LIMIT = 8192

// A reply for a body that could not be read: a code only. Fastify's own text can quote the start of the body, and a body may be a key.
function badBody(error: FastifyError, _request: FastifyRequest, reply: FastifyReply): void {
  const status = error.statusCode !== undefined && error.statusCode >= 400 && error.statusCode < 500 ? error.statusCode : 500
  void reply.code(status).send({ error: status === 413 ? "too_large" : status < 500 ? "bad_value" : "failed" })
}

const realFetch: ProbeFetch = (url, init) => fetch(url, init)

// API providers (beta). Owner only, never the lead's calls. Replies hold names and flags, never a key, and never echo a body
// (every route below that takes a body answers a bad one with a code only).
export function registerProviderRoutes(app: FastifyInstance, deps: ProviderRouteDeps): void {
  const { store, withFreshSnapshot } = deps

  app.get("/api/providers", async () => ({ providers: store.view(), kinds: deps.kinds }))

  // The id in the address must be a known entry.
  const known = (request: FastifyRequest): string | null => {
    const id = stringParam(request, "id")
    return isProviderId(id) && store.view().some((one) => one.id === id) ? id : null
  }
  const failed = (reply: FastifyReply) => reply.code(500).send({ error: "save_failed" })

  app.post("/api/providers", { bodyLimit: KEY_BODY_LIMIT, errorHandler: badBody }, async (request, reply) => {
    if (fromLead(request)) return reply.code(403).send({ error: "forbidden" })
    try {
      const made = await store.create(request.body)
      return made === null ? reply.code(400).send({ error: "bad_value" }) : reply.code(201).send(made)
    } catch {
      return failed(reply)
    }
  })

  app.put("/api/providers/:id", { bodyLimit: KEY_BODY_LIMIT, errorHandler: badBody }, async (request, reply) => {
    if (fromLead(request)) return reply.code(403).send({ error: "forbidden" })
    const id = known(request)
    if (id === null) return reply.code(404).send({ error: "not_found" })
    try {
      const changed = await store.setConfig(id, request.body)
      return changed === null ? reply.code(400).send({ error: "bad_value" }) : reply.send(changed)
    } catch {
      return failed(reply)
    }
  })

  app.delete("/api/providers/:id", async (request, reply) => {
    if (fromLead(request)) return reply.code(403).send({ error: "forbidden" })
    const id = known(request)
    if (id === null) return reply.code(404).send({ error: "not_found" })
    try {
      return (await store.remove(id)) ? reply.code(204).send() : reply.code(404).send({ error: "not_found" })
    } catch {
      return failed(reply)
    }
  })

  app.put("/api/providers/:id/key", { bodyLimit: KEY_BODY_LIMIT, errorHandler: badBody }, async (request, reply) => {
    if (fromLead(request)) return reply.code(403).send({ error: "forbidden" })
    const id = known(request)
    if (id === null) return reply.code(404).send({ error: "not_found" })
    try {
      return (await store.setKey(id, isRecord(request.body) ? request.body.key : undefined)) ? reply.code(204).send() : reply.code(400).send({ error: "bad_key" })
    } catch {
      return failed(reply)
    }
  })

  app.delete("/api/providers/:id/key", async (request, reply) => {
    if (fromLead(request)) return reply.code(403).send({ error: "forbidden" })
    const id = known(request)
    if (id === null) return reply.code(404).send({ error: "not_found" })
    try {
      return (await store.clearKey(id)) ? reply.code(204).send() : reply.code(404).send({ error: "not_found" })
    } catch {
      return failed(reply)
    }
  })

  // Takes an entry's id and nothing else: the address asked is the one saved for it.
  app.post("/api/providers/:id/test", async (request, reply) => {
    if (fromLead(request)) return reply.code(403).send({ error: "forbidden" })
    const id = known(request)
    if (id === null) return reply.code(404).send({ error: "not_found" })
    const result = await store.test(id, deps.fetch ?? realFetch).catch(() => null)
    if (result === null) return reply.code(409).send({ error: "no_test" })
    return reply.send({ ...result, text: probeText(result) })
  })

  // OpenRouter's live list for the model picker, kept an hour per entry; a failed read keeps the last good one.
  const live = new Map<string, { at: number; models: LiveModel[] }>()
  app.get("/api/providers/:id/models", async (request, reply) => {
    if (fromLead(request)) return reply.code(403).send({ error: "forbidden" })
    const id = known(request)
    if (id === null) return reply.code(404).send({ error: "not_found" })
    const now = deps.now?.() ?? Date.now()
    const kept = live.get(id)
    if (kept !== undefined && now - kept.at < LIVE_KEEP_MS) return reply.send({ models: kept.models, checkedAt: kept.at })
    const models = await store.liveModels(id, deps.fetch ?? realFetch).catch(() => null)
    if (models === null) return kept === undefined ? reply.code(502).send({ error: "no_list" }) : reply.send({ models: kept.models, checkedAt: kept.at })
    live.set(id, { at: now, models })
    return reply.send({ models, checkedAt: now })
  })

  // The choice in a body: a provider id, or null for the normal login.
  const chosen = (body: unknown): { ok: true; id: Parameters<ProvidersStore["setSpace"]>[1] } | { ok: false } => {
    const value = isRecord(body) ? body.provider : undefined
    if (value === null) return { ok: true, id: null }
    return isProviderId(value) ? { ok: true, id: value } : { ok: false }
  }

  app.put("/api/spaces/:workspaceId/provider", { bodyLimit: BODY_LIMIT, errorHandler: badBody }, async (request, reply) =>
    withFreshSnapshot(reply, async (fresh) => {
      if (fromLead(request)) return reply.code(403).send({ error: "forbidden" })
      const choice = chosen(request.body)
      if (!choice.ok) return reply.code(400).send({ error: "bad_provider" })
      const space = fresh.spaces.find((candidate) => candidate.id === stringParam(request, "workspaceId"))
      if (!space) return reply.code(404).send({ error: "not_found" })
      try {
        return (await store.setSpace(space, choice.id)) ? reply.code(204).send() : reply.code(409).send({ error: "off" })
      } catch {
        return reply.code(500).send({ error: "save_failed" })
      }
    }),
  )

  app.get("/api/spaces/:workspaceId/provider", async (request, reply) =>
    withFreshSnapshot(reply, async (fresh) => {
      const space = fresh.spaces.find((candidate) => candidate.id === stringParam(request, "workspaceId"))
      return space ? reply.send({ provider: store.spaceChoice(space) }) : reply.code(404).send({ error: "not_found" })
    }),
  )

  // An agent's own provider, only before its first run: an agent keeps what it started on, for resume.
  app.put("/api/agents/:paneId/provider", { bodyLimit: BODY_LIMIT, errorHandler: badBody }, async (request, reply) =>
    withFreshSnapshot(reply, async (fresh) => {
      if (fromLead(request)) return reply.code(403).send({ error: "forbidden" })
      const agent = fresh.agents.find((candidate) => candidate.paneId === stringParam(request, "paneId"))
      if (!agent) return reply.code(404).send({ error: "not_found" })
      if (!deps.supports(agent.agentType)) return reply.code(409).send({ error: "unsupported" })
      const choice = chosen(request.body)
      if (!choice.ok) return reply.code(400).send({ error: "bad_provider" })
      const key = { paneId: agent.paneId, name: agent.name }
      if (store.hasStarted(key)) return reply.code(409).send({ error: "started" })
      try {
        return (await store.setAgent(key, choice.id)) ? reply.code(204).send() : reply.code(409).send({ error: "off" })
      } catch {
        return reply.code(500).send({ error: "save_failed" })
      }
    }),
  )
}

// For the start route: a provider named in the new agent's body must be a known one, on, and fit for the kind; it is saved before the first run.
export function startProvider(store: ProvidersStore, supports: (kind: string) => boolean): NonNullable<StartRouteDeps["provider"]> {
  return {
    valid: (kind, value) => isProviderId(value) && supports(kind) && store.view().some((view) => view.id === value && view.config.enabled),
    choose: async (agent, value) => {
      if (isProviderId(value)) await store.setAgent(agent, value)
    },
    firstRun: (agent, space) => store.firstRun(agent, space),
  }
}
