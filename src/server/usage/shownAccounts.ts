import type { AccountUsage } from "../../shared/types.js"

// Which agents' own logins show plan usage and the sign-in note: only those the owner really uses. Agent-neutral: a kind is just
// a name here. Pure rules; the caller gives the facts. The readings themselves are kept, so a change shows at once.

interface LoginAgent {
  paneId: string
  name: string
  agentType: string
}

export interface LoginFacts<A extends LoginAgent = LoginAgent> {
  // What the owner picked in Setup: agent kinds and API providers.
  picks: readonly string[]
  // What the owner chose for the lead; null when automatic.
  leadChoice: { kind: string; provider: string | null } | null
  // The kind automatic would run the lead on, on its own login; null when none.
  automaticKind: () => Promise<string | null>
  // The agents there now, the lead too.
  agents: readonly A[]
  // Who wrote or got the saved messages, so agents and leads that are gone count.
  past: () => Iterable<LoginAgent>
  // The agent runs, or will first run, on an API provider.
  onProvider: (agent: A) => boolean
  // The same for an agent that is gone: only what it started on is known.
  startedOnProvider: (agent: LoginAgent) => boolean
}

// Picked, chosen for the lead, or an agent runs on it. Only while the owner has picked and chosen nothing do the automatic lead
// and earlier agents count: automatic can name a kind nobody uses.
export async function usesOwnLogin<A extends LoginAgent>(kind: string, facts: LoginFacts<A>): Promise<boolean> {
  if (facts.picks.includes(kind)) return true
  if (facts.leadChoice !== null && facts.leadChoice.kind === kind && facts.leadChoice.provider === null) return true
  if (facts.agents.some((agent) => agent.agentType === kind && !facts.onProvider(agent))) return true
  if (facts.picks.length > 0 || facts.leadChoice !== null) return false
  // An agent still there was judged above, by what it runs on now.
  const here = new Set(facts.agents.map((agent) => agent.paneId))
  for (const agent of facts.past()) if (agent.agentType === kind && !here.has(agent.paneId) && !facts.startedOnProvider(agent)) return true
  return (await facts.automaticKind()) === kind
}

// Leaves out a kind's own login while it is not used. An account the owner added always stays.
export async function shownAccounts<A extends LoginAgent>(accounts: readonly AccountUsage[], ownLogins: readonly { accountLabel: string; kind: string }[], facts: LoginFacts<A>): Promise<AccountUsage[]> {
  const shown: AccountUsage[] = []
  for (const account of accounts) {
    const own = ownLogins.find((login) => login.accountLabel === account.owner)
    if (own === undefined || (await usesOwnLogin(own.kind, facts))) shown.push(account)
  }
  return shown
}

// An agent that has run keeps what it started on; one with a session but no record is from before providers, so on its own login.
// One that has not run yet starts on its own choice or its space's, when its kind can use a provider at all.
export function runsOnProvider(agent: { sessionId: string | null }, can: { providerKind: boolean; started: boolean; startedOn: string | null; first: () => string | null }): boolean {
  if (!can.providerKind) return false
  if (can.started) return can.startedOn !== null
  return agent.sessionId === null && can.first() !== null
}
