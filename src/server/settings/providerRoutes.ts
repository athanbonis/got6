import type { FastifyInstance } from "fastify"
import { isRecord } from "../../shared/guards.js"
import { isProviderId } from "../engine/claude/claudeProviders.js"
import type { WithFreshSnapshot } from "../engine/freshGuard.js"
import { fromLead } from "../core/leadHeader.js"
import type { ProvidersStore } from "./providersStore.js"
import { stringParam } from "../core/requestParams.js"
import type { StartRouteDeps } from "../spaces/startRoutes.js"

export interface ProviderRouteDeps {
  store: ProvidersStore
  // Whether the agent kind can run against an API provider.
  supports: (kind: string) => boolean
  // The kinds that can, for the pages to know where to offer a provider.
  kinds: readonly string[]
  withFreshSnapshot: WithFreshSnapshot
}

const BODY_LIMIT = 2048

// API providers (beta). Owner only, never the lead's calls. Replies hold names and flags, never a key, and never echo a body.
export function registerProviderRoutes(app: FastifyInstance, deps: ProviderRouteDeps): void {
  const { store, withFreshSnapshot } = deps

  app.get("/api/providers", async () => ({ providers: store.view(), kinds: deps.kinds }))

  app.put("/api/providers/:id", { bodyLimit: BODY_LIMIT }, async (request, reply) => {
    if (fromLead(request)) return reply.code(403).send({ error: "forbidden" })
    const id = stringParam(request, "id")
    if (!isProviderId(id)) return reply.code(404).send({ error: "not_found" })
    try {
      return (await store.setConfig(id, request.body)) ? reply.code(204).send() : reply.code(400).send({ error: "bad_value" })
    } catch {
      return reply.code(500).send({ error: "save_failed" })
    }
  })

  // The choice in a body: a provider id, or null for the normal login.
  const chosen = (body: unknown): { ok: true; id: Parameters<ProvidersStore["setSpace"]>[1] } | { ok: false } => {
    const value = isRecord(body) ? body.provider : undefined
    if (value === null) return { ok: true, id: null }
    return isProviderId(value) ? { ok: true, id: value } : { ok: false }
  }

  app.put("/api/spaces/:workspaceId/provider", { bodyLimit: BODY_LIMIT }, async (request, reply) =>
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
  app.put("/api/agents/:paneId/provider", { bodyLimit: BODY_LIMIT }, async (request, reply) =>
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
