import type { SettingsView } from "../../src/shared/got6Settings.js"
import type { KindFacts, KindFeature } from "../../src/shared/types.js"
import { FEATURE_SETTINGS, settingRow, type SettingRow } from "./settingsRows.js"

// One line of a kind's section that is a fact about the kind, not a Got6 setting.
export interface FactRow {
  kind: "fact"
  key: string
  name: string
  note: string
  // What it says on the right; "Not supported for X" when supported is false.
  value: string
  source: string
  supported: boolean
}
export type SectionRow = SettingRow | FactRow
export interface KindSection {
  kind: string
  label: string
  beta: boolean
  installed: boolean
  rows: SectionRow[]
}

interface FeatureInfo {
  name: string
  note: string
  // Said when the kind does not take part; defaults to note.
  without?: string
  value?: string
  source?: string
}

const FEATURES: readonly KindFeature[] = ["subagentModel", "helperCap", "cacheTtl", "keepGoing", "autocompact", "autoHandover", "stepList", "chrome"]

const FEATURE_INFO: Readonly<Record<KindFeature, FeatureInfo>> = {
  subagentModel: { name: "Sub-agent default model", note: "", without: "The Got6 setting does not reach it." },
  helperCap: { name: "Helper cap", note: "" },
  cacheTtl: { name: "Cache TTL", note: "" },
  keepGoing: { name: "Keep-going rule", note: "Added to its prompt: keep a todo list, a check is not the end, do not stop mid-batch. Same text holds the helper guidance.", without: "Nothing is added to its prompt.", value: "Always on", source: "Built in, no switch" },
  autocompact: { name: "Autocompact at the threshold", note: "Agents only, not the lead.", value: "On", source: "From the All agents threshold" },
  autoHandover: { name: "Auto handover", note: "At the end of a turn, never mid-task, starts a fresh agent with its notebook. Claude: at the Handover mark of where it compacts. A compaction also saves its notebook. Others that report a context size: at the token threshold.", without: "No context size is reported, so there is no threshold. Manual handover still works. Not supported.", value: "Supported", source: "Uses the context size it reports" },
  stepList: { name: "Step list for stall nudge and Progress", note: "Got6 only reads it.", without: "Progress shows \"No step list yet\".", value: "Read-only", source: "The agent's own list" },
  chrome: { name: "Claude in Chrome", note: "" },
}

function fact(key: string, name: string, note: string, value: string, source: string, supported: boolean, label: string): FactRow {
  return { kind: "fact", key, name, note, value: supported ? value : `Not supported for ${label}`, source: supported ? source : "", supported }
}

function featureRow(feature: KindFeature, facts: KindFacts, view: SettingsView | null): SectionRow {
  const info = FEATURE_INFO[feature]
  const supported = facts.honours.includes(feature)
  const def = FEATURE_SETTINGS[feature]
  if (supported && def !== undefined) return settingRow(def, view)
  return fact(feature, info.name, supported ? info.note : (info.without ?? info.note), info.value ?? "", info.source ?? "", supported, facts.label)
}

// The rows of one kind's section: what the adapter says it can do, then each feature it takes part in or does not.
export function kindRows(facts: KindFacts, view: SettingsView | null): SectionRow[] {
  const rows: SectionRow[] = []
  const hasModels = facts.models.length > 0
  const hasEfforts = facts.efforts.length > 0
  if (hasModels || hasEfforts) {
    const effort = hasEfforts ? `Effort ${facts.efforts[0]} to ${facts.efforts[facts.efforts.length - 1]}.` : ""
    const note = [hasModels ? facts.models.join(", ") : "", effort].filter((part) => part !== "").join(". ")
    rows.push(fact("models", hasModels ? "Models and effort" : "Effort", note, "per agent", "Set per agent", true, facts.label))
  }
  if (!hasModels) rows.push(fact("no-models", "Model choice", "Uses the agent's own default.", "", "", false, facts.label))
  if (facts.worktree !== null) {
    const byGot6 = facts.worktree === "got6"
    rows.push(fact("worktree", "Worktrees", "Same folder and branch pattern for every kind.", byGot6 ? "Got6 makes it" : "Agent makes it", byGot6 ? "Got6, the agent has no flag" : "The agent's own flag", true, facts.label))
  }
  const shown = [facts.planUsage ? "Plan usage" : "", facts.commands ? "Skills and slash commands" : "", facts.images ? "Images" : ""].filter((part) => part !== "")
  if (shown.length > 0) rows.push(fact("shown", shown.join(", "), "Read-only. Got6 never edits the agent's own files.", "Shown", "The agent's own files", true, facts.label))
  const missing = [facts.planUsage ? "" : "Plan usage", facts.commands ? "" : "Slash commands", facts.images ? "" : "Images"].filter((part) => part !== "")
  if (missing.length > 0) rows.push(fact("missing", missing.join(", "), "", "", "", false, facts.label))
  if (!facts.got6Tools) rows.push(fact("no-tools", "Lead desk and Got6 tools (ask_owner)", "It asks you in its replies instead.", "", "", false, facts.label))
  for (const feature of FEATURES) rows.push(featureRow(feature, facts, view))
  return rows
}

export function buildKindSections(view: SettingsView | null, facts: Readonly<Record<string, KindFacts>>): KindSection[] {
  return Object.entries(facts).map(([kind, one]) => ({ kind, label: one.label, beta: one.beta, installed: one.installed, rows: kindRows(one, view) }))
}

export function sectionId(kind: string): string {
  return `settings-kind-${kind}`
}
