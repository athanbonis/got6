import { SOURCE_LABELS, type ConnectionsFacts, type Found } from "../../shared/connections.js"

// The status line that tells the lead which connectors (Slack, Gmail, Calendar, Jira) it and the agents have, so it hands
// connector work to an agent that has them. From what each kind's latest run reported; sources only. Agent-neutral.

export interface KindConnectors {
  facts: ConnectionsFacts
  // The latest run's report; null before any.
  found: readonly Found[] | null
}

function kindText(kind: KindConnectors): string | null {
  const { facts, found } = kind
  if (facts.learns === "none") return null
  if (facts.learns === "unknown") return `${facts.label}: not known`
  if (found === null) return `${facts.label}: not reported yet`
  const blocked = new Set(facts.blocked?.sources ?? [])
  const usable = found.filter((entry) => !blocked.has(entry.source))
  const ready = usable.filter((entry) => entry.state === "connected").map((entry) => SOURCE_LABELS[entry.source])
  const named = (state: string): string[] => usable.filter((entry) => entry.state === state).map((entry) => SOURCE_LABELS[entry.source])
  const connecting = named("connecting")
  const signIn = named("needs_auth")
  const warning = facts.warning?.() ?? null
  const parts = [ready.length === 0 ? "none" : ready.join(", "), ...(connecting.length === 0 ? [] : [`still connecting: ${connecting.join(", ")}`]), ...(signIn.length === 0 ? [] : [`needs sign-in: ${signIn.join(", ")}`]), ...(warning === null ? [] : [warning])]
  return `${facts.label}: ${parts.join("; ")}`
}

// leadTrimmed: the lead's run started without the owner's own connectors; null when not known.
export function connectorsLine(input: { leadTrimmed: boolean | null; kinds: readonly KindConnectors[] }): string {
  const own = input.leadTrimmed === true ? "you have none (Trimmed lead is on in Settings), and neither do your own helpers (they share your setup), so hand connector work to a Got6 agent that has it" : input.leadTrimmed === false ? "you have the owner's own" : "yours are not known"
  const kinds = input.kinds.map(kindText).filter((text): text is string => text !== null)
  return `Connectors: ${own}. Agents: ${kinds.length === 0 ? "none known" : kinds.join(" · ")}.`
}
