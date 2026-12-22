import type { ModelOption } from "../../src/shared/types.js"
import { samePlace } from "../../src/shared/place.js"
import { ROLES, type Preset, type PresetPick } from "../../src/shared/presets.js"
import type { Role } from "../../src/shared/roleModels.js"
import type { Moved } from "./presetApi.js"
import type { PlaceView } from "./placeApi.js"
import type { ResearchPage } from "./researchApi.js"

// The preset sheet's texts. Pure.

export interface Labels {
  places: readonly PlaceView[]
  modelsFor: (kind: string) => readonly ModelOption[]
  effortsFor: (kind: string) => readonly ModelOption[]
  // Research first's settings per preset; absent or null: no research line.
  research?: ResearchPage | null
}

// "Opus 5.6 · high"; the place first when it isn't a kind's own login ("OpenRouter · kestrel/coder · high"), "Codex · …" when
// it is another kind than the first place's. A pick with no kind or model reads "Default".
export function pickLine(pick: PresetPick, labels: Labels): string {
  const first = labels.places[0]
  const place = pick.kind === null ? null : labels.places.find((one) => samePlace(one, { kind: pick.kind as string, provider: pick.provider }))
  const showPlace = pick.kind !== null && (pick.provider !== null || (first !== undefined && first.kind !== pick.kind))
  const model = pick.model === null ? "Default" : pick.kind === null || pick.provider !== null ? (labelIn(labels, pick.model) ?? pick.model) : (labels.modelsFor(pick.kind).find((one) => one.id === pick.model)?.label ?? pick.model)
  const effort = pick.effort === null ? null : (pick.kind === null ? pick.effort : (labels.effortsFor(pick.kind).find((one) => one.id === pick.effort)?.label ?? pick.effort))
  return [showPlace ? (place?.chip ?? pick.kind) : null, model, effort].filter((part): part is string => part !== null).join(" · ")
}

// A model id from before presets names no kind: any kind's label for it.
function labelIn(labels: Labels, id: string): string | null {
  for (const place of labels.places) {
    const found = labels.modelsFor(place.kind).find((one) => one.id === id)
    if (found !== undefined) return found.label
  }
  return null
}

export function changedRoles(from: Preset, to: Preset): Role[] {
  return ROLES.filter((role) => JSON.stringify(from.roles[role]) !== JSON.stringify(to.roles[role]))
}

// After a switch or an edit: what moved now, what moves when a turn ends, what stayed.
export function movedText(name: string, moved: Moved): string {
  const parts = [`${name} is on.`]
  if (moved.now > 0) parts.push(`${count(moved.now)} switched.`)
  if (moved.queued > 0) parts.push(`${count(moved.queued)} ${moved.queued === 1 ? "switches" : "switch"} when ${moved.queued === 1 ? "its" : "their"} turn ends.`)
  if (moved.kept.length > 0) parts.push(`${moved.kept.join(", ")} couldn't move and ${moved.kept.length === 1 ? "stays" : "stay"} as before.`)
  if (moved.now === 0 && moved.queued === 0 && moved.kept.length === 0) parts.push("Running agents were on it already; new ones start on it.")
  return parts.join(" ")
}

const count = (n: number): string => (n === 1 ? "1 agent" : `${n} agents`)

// Three names, then a count: "ada, bo, cy and 2 more".
export const someNames = (list: readonly { name: string }[]): string => list.slice(0, 3).map((one) => one.name).join(", ") + (list.length > 3 ? ` and ${list.length - 3} more` : "")

// The sheet's foot: agents on their own pick (reset by the next switch; three names, then a count) and projects on their own preset.
export function footText(ownPicks: readonly { name: string }[], projects: readonly { label: string; preset: string }[]): string | null {
  const lines: string[] = []
  const n = ownPicks.length
  const names = someNames(ownPicks)
  if (n > 0) lines.push(n === 1 ? `${names} is on its own pick; a switch moves it back.` : `${n} agents are on their own pick (${names}); a switch moves them back.`)
  for (const project of projects) lines.push(`${project.label} has its own preset, ${project.preset}.`)
  return lines.length === 0 ? null : lines.join(" ")
}

// A preset's pick for a role as the picker's start: one with no kind starts on the first place.
export function pickerStart(pick: PresetPick, places: readonly PlaceView[]): { kind: string; provider: string | null; model: string | null; effort: string | null } {
  if (pick.kind !== null) return { kind: pick.kind, provider: pick.provider, model: pick.model, effort: pick.effort }
  const first = places.find((one) => one.state === "ready") ?? places[0]
  return { kind: first?.kind ?? "", provider: null, model: pick.model, effort: pick.effort }
}
