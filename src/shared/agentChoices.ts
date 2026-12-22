import { KIND_FEATURES, type KindFeature } from "./types.js"
import type { ToolState } from "./firstRun.js"

// Setup's "which agents do you use": agents and API providers as equals. The server builds the list from what the
// adapters and the provider module declare; this file holds the shapes and the pure answers over them.

// A tool state, or "needs-config": a provider that still needs a key name or an address.
export type ChoiceState = ToolState | "needs-config"

// What a choice can do, from the adapters' own facts. canLead null: not known (not counted as yes).
export interface ChoiceFacts {
  canLead: boolean | null
  hasGot6Tools: boolean
  // As the lead it runs held: no commands, no edits, files only through Got6.
  leadHeld: boolean
  // Only runs read-only (no edits, no commands).
  readOnly: boolean
  beta: boolean
  honours: KindFeature[]
}

export type LimitCode = "cannot-lead" | "lead-unknown" | "held-lead" | "no-got6-tools" | "read-only" | "beta" | "missing-features"

export interface ChoiceLimit {
  code: LimitCode
  text: string
  // For missing-features: which ones.
  features?: KindFeature[]
}

// A provider's settings as Setup sees them: names and flags only, never a key.
export interface ChoiceProvider {
  // Off in Settings is a normal start, not a fault.
  enabled: boolean
  // The NAME of the environment variable; "" when none is named.
  keyEnv: string
  // Whether that variable has a value now. Not that the key was ever tried.
  keyPresent: boolean
  // Whether a key was pasted in Settings for it (never the key).
  keySet: boolean
  // The entry's type (openrouter, bedrock, anthropic-compatible, local), for the boxes Setup shows.
  type: string
  // Only a model is missing (a local server needs one; Setup has no box for it, Settings does).
  needsModel: boolean
}

export interface AgentChoice {
  id: string
  label: string
  kind: "agent" | "provider"
  state: ChoiceState
  // One plain line: what was found.
  text: string
  fix: string | null
  command: string | null
  link: string | null
  // Its own login: true signed in, false signed out, null can't be told or it has none (a provider). Never a guess.
  login: boolean | null
  facts: ChoiceFacts
  limits: ChoiceLimit[]
  provider: ChoiceProvider | null
}

const FEATURE_WORDS: Readonly<Record<KindFeature, string>> = {
  subagentModel: "a model for helpers",
  helperCap: "a helper limit",
  cacheTtl: "cache time",
  keepGoing: "keep going",
  autocompact: "auto compact",
  autoHandover: "auto handover",
  stepList: "the step list",
  chrome: "Chrome",
  artifacts: "claude.ai artifacts",
}

const HELD_LEAD = "As the lead it asks you before most commands and can't edit files yet, and it reads files only through Got6."

// What it can't do yet, each line only while its fact says so: a fact that changes changes the answer.
export function choiceLimits(facts: ChoiceFacts): ChoiceLimit[] {
  const limits: ChoiceLimit[] = []
  if (facts.canLead === false) limits.push({ code: "cannot-lead", text: "Can't be the lead yet." })
  if (facts.canLead === null) limits.push({ code: "lead-unknown", text: "Whether it can be the lead is not known yet." })
  if (facts.canLead === true && facts.leadHeld) limits.push({ code: "held-lead", text: HELD_LEAD })
  if (!facts.hasGot6Tools) limits.push({ code: "no-got6-tools", text: "Can't use Got6's tools yet, so it asks you in its replies." })
  if (facts.readOnly) limits.push({ code: "read-only", text: "Read-only: it can't edit files or run commands." })
  const missing = KIND_FEATURES.filter((feature) => !facts.honours.includes(feature))
  if (missing.length > 0) limits.push({ code: "missing-features", text: `Some Got6 settings don't reach it yet: ${missing.map((feature) => FEATURE_WORDS[feature]).join(", ")}.`, features: missing })
  if (facts.beta) limits.push({ code: "beta", text: "Beta." })
  return limits
}

const CANT_WORDS: Readonly<Partial<Record<LimitCode, string>>> = {
  "cannot-lead": "run the lead",
  "no-got6-tools": "use Got6's tools",
  "read-only": "edit files (it only reads)",
}

// The short line under a picked choice: only a plain no. Beta is a mark by the name; missing settings stay in limits.
export function cantYetLine(limits: readonly ChoiceLimit[]): string | null {
  const words = limits.flatMap((limit) => CANT_WORDS[limit.code] ?? [])
  if (words.length === 0) return null
  const last = words[words.length - 1]
  return `Can't yet: ${words.length === 1 ? last : `${words.slice(0, -1).join(", ")}, or ${last}`}.`
}

// What it can't do yet as the lead, when it can lead at all.
export const heldLeadLine = (limits: readonly ChoiceLimit[]): string | null => limits.find((limit) => limit.code === "held-lead")?.text ?? null

export type ChoiceWork = "works" | "unknown" | "broken"

// ready works; no answer yet (none, pending, did not answer) is unknown; anything else is broken.
export function choiceWork(state: ChoiceState | "pending" | undefined): ChoiceWork {
  if (state === "ready") return "works"
  if (state === undefined || state === "pending" || state === "no-answer") return "unknown"
  return "broken"
}

export interface PicksSummary {
  works: string[]
  unknown: string[]
  broken: string[]
  // At least one pick works.
  anyWorks: boolean
  // A pick that works can run the lead.
  anyCanLead: boolean
  // A pick that works has no known answer on the lead; not counted as yes.
  leadUnknown: boolean
  // Some pick works, none can lead and none is unknown on it: say so before the owner finishes.
  noLead: boolean
}

// Given the picks and what is known of each (a missing entry has not answered yet).
export function summarizePicks(picks: readonly string[], known: ReadonlyMap<string, Pick<AgentChoice, "state" | "facts"> | "pending">): PicksSummary {
  const works: string[] = []
  const unknown: string[] = []
  const broken: string[] = []
  let anyCanLead = false
  let leadUnknown = false
  for (const id of picks) {
    const entry = known.get(id)
    const state = entry === undefined || entry === "pending" ? undefined : entry.state
    const work = choiceWork(state)
    if (work === "unknown") unknown.push(id)
    else if (work === "broken") broken.push(id)
    else if (entry !== undefined && entry !== "pending") {
      works.push(id)
      if (entry.facts.canLead === true) anyCanLead = true
      else if (entry.facts.canLead === null) leadUnknown = true
    }
  }
  return { works, unknown, broken, anyWorks: works.length > 0, anyCanLead, leadUnknown, noLead: works.length > 0 && !anyCanLead && !leadUnknown }
}
