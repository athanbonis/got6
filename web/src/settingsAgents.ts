import type { SettingsView } from "../../src/shared/got6Settings.js"
import type { KindFacts } from "../../src/shared/types.js"
import { FEATURE_SETTINGS, settingRow, type SettingRow } from "./settingsRows.js"

// One installed agent's own Got6 settings. What an agent can't do is in docs/engines.md, not here.
export interface KindSection {
  kind: string
  label: string
  beta: boolean
  rows: SettingRow[]
}

export function kindRows(facts: KindFacts, view: SettingsView | null): SettingRow[] {
  return facts.honours.flatMap((feature) => {
    const def = FEATURE_SETTINGS[feature]
    if (def === undefined) return []
    const row = settingRow(def, view)
    // Why artifacts are off now goes after the row's own note.
    return [feature === "artifacts" && facts.artifactsOff ? { ...row, note: `${row.note} ${facts.artifactsOff}` } : row]
  })
}

// Only agents that are installed and have a setting of their own.
export function buildKindSections(view: SettingsView | null, facts: Readonly<Record<string, KindFacts>>): KindSection[] {
  return Object.entries(facts)
    .filter(([, one]) => one.installed)
    .map(([kind, one]) => ({ kind, label: one.label, beta: one.beta, rows: kindRows(one, view) }))
    .filter((section) => section.rows.length > 0)
}

export function sectionId(kind: string): string {
  return `settings-kind-${kind}`
}
