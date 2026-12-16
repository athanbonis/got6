import type { EngineSnapshot } from "../engine/engine.js"
import { resolveLeadEngine } from "../settings/leadEngine.js"
import type { LeadEngineStore } from "../settings/leadEngineStore.js"
import type { LeadFacts } from "../settings/leadEngine.js"
import type { ProvidersStore } from "../settings/providersStore.js"
import { runsOnProvider, usesOwnLogin, type LoginFacts } from "../usage/shownAccounts.js"

// The facts usesOwnLogin needs, built once for both places that ask it: what the page shows and what the plan usage poller reads.
export interface OwnLoginSources {
  // What the owner picked in Setup.
  picks: () => readonly string[]
  leadEngine: { store: Pick<LeadEngineStore, "get" | "unusable">; facts: () => LeadFacts }
  providers?: Pick<ProvidersStore, "hasStarted" | "startedProvider" | "firstRun" | "agentChoice">
  // Who wrote or got the saved messages.
  past: () => Iterable<{ paneId: string; name: string; agentType: string }>
}

export type OwnLoginAgent = EngineSnapshot["agents"][number]

export function ownLoginFacts(sources: OwnLoginSources, snapshot: Pick<EngineSnapshot, "agents" | "spaces"> | null): LoginFacts<OwnLoginAgent> {
  const facts = sources.leadEngine.facts()
  const providers = sources.providers
  return {
    picks: sources.picks(),
    leadChoice: sources.leadEngine.store.get(),
    automaticKind: async () => {
      const resolved = await resolveLeadEngine(null, facts, sources.leadEngine.store.unusable())
      return resolved.ok ? resolved.run.kind : null
    },
    agents: snapshot?.agents ?? [],
    past: sources.past,
    onProvider: (agent) => {
      const space = snapshot?.spaces.find((one) => one.id === agent.workspaceId)
      return providers !== undefined && runsOnProvider(agent, { providerKind: facts.providerKind(agent.agentType), started: providers.hasStarted(agent), startedOn: providers.startedProvider(agent), first: () => (space ? (providers.firstRun(agent, space)?.id ?? null) : providers.agentChoice(agent)) })
    },
    startedOnProvider: (agent) => (providers?.startedProvider(agent) ?? null) !== null,
  }
}

// Whether a kind's own login is used now, from fresh facts. A kind with no lead engine to ask counts as used.
export async function ownLoginUsed(kind: string, sources: OwnLoginSources, snapshot: Pick<EngineSnapshot, "agents" | "spaces"> | null): Promise<boolean> {
  return usesOwnLogin(kind, ownLoginFacts(sources, snapshot))
}
