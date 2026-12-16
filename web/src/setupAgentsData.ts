import type { AgentChoice, ChoiceFacts, ChoiceLimit, ChoiceProvider, ChoiceState, LimitCode } from "../../src/shared/agentChoices.js"
import { parsePicks, TOOL_STATES } from "../../src/shared/firstRun.js"
import { isRecord } from "../../src/shared/guards.js"
import { KIND_FEATURES } from "../../src/shared/types.js"

// What the server says about the agents and the lead, checked before use. A row that does not fit is left out.

const STATES: readonly ChoiceState[] = [...TOOL_STATES, "needs-config"]
const LIMITS: readonly LimitCode[] = ["cannot-lead", "lead-unknown", "held-lead", "no-got6-tools", "read-only", "beta", "missing-features"]

const text = (value: unknown): string | null => (typeof value === "string" ? value : null)
const yesNo = (value: unknown): boolean | null => (typeof value === "boolean" ? value : null)

function factsFrom(value: unknown): ChoiceFacts | null {
  if (!isRecord(value) || typeof value.hasGot6Tools !== "boolean" || typeof value.readOnly !== "boolean" || typeof value.beta !== "boolean") return null
  const honours: readonly unknown[] = Array.isArray(value.honours) ? value.honours : []
  return { canLead: yesNo(value.canLead), hasGot6Tools: value.hasGot6Tools, leadHeld: value.leadHeld === true, readOnly: value.readOnly, beta: value.beta, honours: KIND_FEATURES.filter((feature) => honours.includes(feature)) }
}

function limitsFrom(value: unknown): ChoiceLimit[] {
  if (!Array.isArray(value)) return []
  return value.flatMap((item): ChoiceLimit[] => {
    const code = isRecord(item) ? LIMITS.find((known) => known === item.code) : undefined
    return isRecord(item) && code !== undefined && typeof item.text === "string" ? [{ code, text: item.text }] : []
  })
}

function providerFrom(value: unknown): ChoiceProvider | null {
  return isRecord(value) && typeof value.enabled === "boolean" && typeof value.keyEnv === "string" && typeof value.keyPresent === "boolean" ? { enabled: value.enabled, keyEnv: value.keyEnv, keyPresent: value.keyPresent } : null
}

export function choiceFrom(value: unknown): AgentChoice | null {
  if (!isRecord(value) || typeof value.id !== "string" || typeof value.label !== "string" || typeof value.text !== "string") return null
  const kind = value.kind === "agent" || value.kind === "provider" ? value.kind : null
  const state = STATES.find((known) => known === value.state)
  const facts = factsFrom(value.facts)
  const provider = providerFrom(value.provider)
  if (kind === null || state === undefined || facts === null || (kind === "provider" && provider === null)) return null
  return { id: value.id, label: value.label, kind, state, text: value.text, fix: text(value.fix), command: text(value.command), link: text(value.link), login: yesNo(value.login), facts, limits: limitsFrom(value.limits), provider }
}

export interface ChoicesAnswer {
  choices: AgentChoice[]
  // Saved before; empty when the owner never picked.
  picks: string[]
}

export function choicesFrom(value: unknown): ChoicesAnswer | null {
  if (!isRecord(value) || !Array.isArray(value.choices)) return null
  return { choices: value.choices.flatMap((item) => choiceFrom(item) ?? []), picks: parsePicks(value.picks) }
}

// One way to run the lead: an agent kind on its own login (provider null) or on an API provider.
export interface LeadWay {
  kind: string
  provider: string | null
}

export interface LeadRow extends LeadWay {
  label: string
  canLead: boolean
  ready: boolean
}

export interface LeadEngine {
  // What the owner chose; null is automatic.
  choice: LeadWay | null
  // What a start would run now; null when none can.
  effective: LeadWay | null
  rows: LeadRow[]
}

function wayFrom(value: unknown): LeadWay | null {
  return isRecord(value) && typeof value.kind === "string" && (value.provider === null || typeof value.provider === "string") ? { kind: value.kind, provider: value.provider } : null
}

// null when it can't be read: a choice that does not fit must never look like "automatic".
export function leadEngineFrom(value: unknown): LeadEngine | null {
  if (!isRecord(value) || !Array.isArray(value.choices) || !isRecord(value.effective)) return null
  const choice = wayFrom(value.choice)
  if (value.choice !== null && choice === null) return null
  const rows = value.choices.flatMap((item): LeadRow[] => {
    const way = wayFrom(item)
    return way !== null && isRecord(item) && typeof item.label === "string" ? [{ ...way, label: item.label, canLead: item.canLead === true, ready: item.ready === true }] : []
  })
  return { choice, effective: value.effective.ok === true ? wayFrom(value.effective.run) : null, rows }
}

export const sameWay = (a: LeadWay | null, b: LeadWay | null): boolean => a === b || (a !== null && b !== null && a.kind === b.kind && a.provider === b.provider)
