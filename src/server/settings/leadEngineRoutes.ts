import type { FastifyInstance } from "fastify"
import { fromLead } from "../core/leadHeader.js"
import { PROVIDER_LABELS, type ProviderId } from "../engine/claude/claudeProviders.js"
import { checkLeadEngineBody, resolveLeadEngine, type LeadEngineChoice, type LeadFacts, type LeadResolved } from "./leadEngine.js"
import type { LeadEngineStore } from "./leadEngineStore.js"

export interface LeadEngineRouteDeps {
  store: LeadEngineStore
  facts: () => LeadFacts
  // The providers the page may offer; absent when API providers are not wired.
  providers?: { ids: readonly ProviderId[]; ready: (id: ProviderId) => boolean; enabled: (id: ProviderId) => boolean }
  // For the page: the kind's own name.
  label: (kind: string) => string
}

export interface LeadChoice {
  kind: string
  // null: the kind's own login.
  provider: ProviderId | null
  label: string
  canLead: boolean
  ready: boolean
}

export interface LeadEngineView {
  // What the owner chose; null is automatic.
  choice: LeadEngineChoice | null
  // What a lead start would run now, or why none can.
  effective: LeadResolved
  // Agent kinds that can lead at all (what a choice may name), whether or not installed or signed in.
  kinds: { kind: string; label: string; providerKind: boolean }[]
  // Every way to run the lead that Got6 knows, possible or not: one per agent kind's own login, one per provider on a
  // provider-capable kind. canLead says whether it could ever lead; ready whether it could start now.
  choices: LeadChoice[]
  // Names and flags only, never a key.
  providers: { id: ProviderId; label: string; enabled: boolean; ready: boolean }[]
}

// Every kind with its own login, then every provider on each provider-capable kind that can lead.
export function leadChoices(deps: LeadEngineRouteDeps): LeadChoice[] {
  const facts = deps.facts()
  const own = facts.allKinds.map((kind) => ({ kind, provider: null, label: deps.label(kind), canLead: facts.kinds.includes(kind), ready: facts.kinds.includes(kind) && facts.installed(kind) }))
  const viaProvider = facts.allKinds.filter((kind) => facts.providerKind(kind)).flatMap((kind) => (deps.providers?.ids ?? []).map((id) => ({ kind, provider: id, label: PROVIDER_LABELS[id], canLead: facts.kinds.includes(kind), ready: facts.kinds.includes(kind) && facts.installed(kind) && deps.providers?.ready(id) === true })))
  return [...own, ...viaProvider]
}

export async function leadEngineView(deps: LeadEngineRouteDeps): Promise<LeadEngineView> {
  const facts = deps.facts()
  const choice = deps.store.get()
  return {
    choice,
    effective: await resolveLeadEngine(choice, facts),
    kinds: facts.kinds.map((kind) => ({ kind, label: deps.label(kind), providerKind: facts.providerKind(kind) })),
    choices: leadChoices(deps),
    providers: (deps.providers?.ids ?? []).map((id) => ({ id, label: PROVIDER_LABELS[id], enabled: deps.providers?.enabled(id) === true, ready: deps.providers?.ready(id) === true })),
  }
}

const BODY_LIMIT = 1024

// Lead engine: the owner on this computer only (never the lead's calls; the phone list refuses it). A new choice takes effect
// at the lead's next fresh start; a running lead keeps what it started on.
export function registerLeadEngineRoutes(app: FastifyInstance, deps: LeadEngineRouteDeps): void {
  app.get("/api/lead-desk/engine", async () => leadEngineView(deps))

  app.put("/api/lead-desk/engine", { bodyLimit: BODY_LIMIT }, async (request, reply) => {
    if (fromLead(request)) return reply.code(403).send({ error: "forbidden" })
    const checked = checkLeadEngineBody(request.body, deps.facts())
    if (!checked.ok) return reply.code(400).send({ error: "bad_value" })
    if (checked.choice?.provider != null && deps.providers?.enabled(checked.choice.provider) !== true) return reply.code(409).send({ error: "off" })
    try {
      await deps.store.set(checked.choice)
    } catch {
      return reply.code(500).send({ error: "save_failed" })
    }
    return reply.code(204).send()
  })
}
