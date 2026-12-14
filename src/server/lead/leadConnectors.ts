import { SOURCE_LABELS, type ConnectionsFacts, type Found } from "../../shared/connections.js"

// What the lead is told about connectors (Slack, Gmail, Calendar, Jira): its own, and each agent's from that agent's own
// latest report, so it uses its own when it has them and otherwise sends the work to an agent that lists them.
// Sources only, never server names. Agent-neutral.

export interface KindConnectors {
  facts: ConnectionsFacts
}

// "Slack, Gmail; still connecting: Calendar; needs sign-in: Jira", or "none".
export function foundText(found: readonly Found[], blocked: readonly string[] = []): string {
  const usable = found.filter((entry) => !blocked.includes(entry.source))
  const named = (state: Found["state"]): string[] => usable.filter((entry) => entry.state === state).map((entry) => SOURCE_LABELS[entry.source])
  const ready = named("connected")
  const connecting = named("connecting")
  const signIn = named("needs_auth")
  return [ready.length === 0 ? "none" : ready.join(", "), ...(connecting.length === 0 ? [] : [`still connecting: ${connecting.join(", ")}`]), ...(signIn.length === 0 ? [] : [`needs sign-in: ${signIn.join(", ")}`])].join("; ")
}

// An agent's part of its status line; "" when its kind never reports connectors.
export function agentConnectorsText(facts: ConnectionsFacts | null, found: readonly Found[] | null): string {
  if (facts === null || facts.learns === "none") return ""
  if (facts.learns === "unknown") return " · connectors: not known"
  if (found === null) return " · connectors: not reported yet"
  return ` · connectors: ${foundText(found, facts.blocked?.sources ?? [])}`
}

// lead.off: Settings turned the lead's connectors off; lead.found: its own latest report. warnings: anything in Got6's
// own environment that keeps a kind's connectors off.
export function connectorsLine(input: { lead: { off: boolean | null; found: readonly Found[] | null }; kinds: readonly KindConnectors[] }): string {
  const { off, found } = input.lead
  const own =
    off === true
      ? "you have none (Lead uses my connectors is off in Settings), and neither do your own helpers, so send connector work to a Got6 agent whose line lists it"
      : found === null
        ? "yours are not reported yet; your own helpers share yours"
        : `yours: ${foundText(found)}; your own helpers share yours`
  const warnings = input.kinds.map((kind) => kind.facts.warning?.() ?? null).filter((text): text is string => text !== null)
  return [`Connectors: ${own}. Each agent's line shows its own.`, ...warnings].join(" ")
}
