// Presets: one saved set of picks for every role (where it runs, model, effort). Pure rules; the store is
// server/presets/presetStore.ts, the routes server/presets/presetRoutes.ts. Agent-neutral: kinds, providers and ids are names.
// Order that wins for an agent: the project's preset > the Got6 preset > the kind's own default. A switch resets an agent's own pick.

import { parseSetting, type ResearchSetting } from "./research.js"
import { ROLES, ROLE_LABELS, type Role, type RoleModels } from "./roleModels.js"

// kind null: whatever kind the start picks (a choice from before presets, which named no kind). null model or effort: the default.
export interface PresetPick {
  kind: string | null
  provider: string | null
  model: string | null
  effort: string | null
}

export interface Preset {
  id: string
  name: string
  what: string
  builtIn: boolean
  roles: Record<Role, PresetPick>
  // A built-in that differs from how it came (shown in lists only; never stored).
  edited?: boolean
  // What it does about Research first, when the owner set it; absent: the preset's own default (research.ts presetResearch).
  research?: ResearchSetting
}

export interface PresetsState {
  // The Got6 preset: the lead and every project that has none of its own.
  active: string
  // The owner's own presets and edited built-ins (same id as the built-in).
  saved: Preset[]
  // A project's own preset, by space id.
  projects: Record<string, string>
}

export const BUILT_IN_IDS = ["thrifty", "standard", "deep"] as const
export type BuiltInId = (typeof BUILT_IN_IDS)[number]

export const BUILT_IN_TEXT: Record<BuiltInId, { name: string; what: string }> = {
  thrifty: { name: "Thrifty", what: "Lighter models and effort for most work." },
  standard: { name: "Standard", what: "A strong model builds and leads, a lighter one reviews." },
  deep: { name: "Deep", what: "The strongest models lead and review, high effort." },
}

export const ROLE_WHAT: Record<Role, string> = { lead: "runs the team, talks to you", builder: "writes the code", reviewer: "checks others' work", quiet: "small checks and sweeps" }
export { ROLES, ROLE_LABELS }

export const NO_PICK: PresetPick = { kind: null, provider: null, model: null, effort: null }

export const MAX_PRESETS = 40
const MAX_NAME = 40
const MAX_ID = 200

export const isBuiltInId = (id: string): id is BuiltInId => (BUILT_IN_IDS as readonly string[]).includes(id)

const cleanText = (value: unknown, max: number): string | null | undefined =>
  value === undefined || value === null || value === "" ? null : typeof value === "string" && value.length <= max && !/[\u0000-\u001f]/.test(value) ? value : undefined

const cleanId = (value: unknown): string | null | undefined => {
  const text = cleanText(value, MAX_ID)
  return text === null || text === undefined ? text : /^[\w.:/[\]@-]+$/.test(text) ? text : undefined
}

// A pick from stored or sent JSON; null when it is not one. Whether a kind has an id is decided by the caller.
export function parsePick(raw: unknown): PresetPick | null {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return null
  const found = raw as Record<string, unknown>
  const kind = found.kind === undefined || found.kind === null ? null : typeof found.kind === "string" && /^[a-z][a-z0-9-]{0,31}$/.test(found.kind) ? found.kind : undefined
  const provider = cleanId(found.provider)
  const model = cleanId(found.model)
  const effort = cleanId(found.effort)
  if (kind === undefined || provider === undefined || model === undefined || effort === undefined) return null
  // A provider needs a kind to run it.
  return { kind, provider: kind === null ? null : provider, model, effort }
}

export function parseRoles(raw: unknown): Record<Role, PresetPick> | null {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return null
  const out = {} as Record<Role, PresetPick>
  for (const role of ROLES) {
    const value = (raw as Record<string, unknown>)[role]
    const pick = value === undefined ? NO_PICK : parsePick(value)
    if (pick === null) return null
    out[role] = pick
  }
  return out
}

export const cleanName = (value: unknown): string | null => {
  if (typeof value !== "string") return null
  const name = value.replace(/\s+/g, " ").trim()
  return name.length > 0 && name.length <= MAX_NAME && !/[\u0000-\u001f]/.test(name) ? name : null
}

const isPresetId = (value: unknown): value is string => typeof value === "string" && /^[a-z0-9][a-z0-9-]{0,47}$/.test(value)

function parsePreset(raw: unknown): Preset | null {
  if (typeof raw !== "object" || raw === null) return null
  const found = raw as Record<string, unknown>
  const name = cleanName(found.name)
  const roles = parseRoles(found.roles)
  if (!isPresetId(found.id) || name === null || roles === null) return null
  const what = cleanText(found.what, 200) ?? ""
  const research = parseSetting(found.research)
  return { id: found.id, name, what, builtIn: isBuiltInId(found.id), roles, ...(research === undefined ? {} : { research }) }
}

// presets.json as stored; anything odd is dropped, never an error. active falls back to "standard".
export function parsePresets(raw: unknown): PresetsState {
  const found = typeof raw === "object" && raw !== null && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {}
  const seen = new Set<string>()
  const saved = (Array.isArray(found.saved) ? found.saved : []).flatMap((one) => {
    const preset = parsePreset(one)
    if (preset === null || seen.has(preset.id)) return []
    seen.add(preset.id)
    return [preset]
  }).slice(0, MAX_PRESETS)
  const known = (id: unknown): id is string => isPresetId(id) && (isBuiltInId(id) || seen.has(id))
  const projects: Record<string, string> = {}
  if (typeof found.projects === "object" && found.projects !== null && !Array.isArray(found.projects))
    for (const [space, id] of Object.entries(found.projects as Record<string, unknown>)) if (space.length <= 200 && known(id)) projects[space] = id
  return { active: known(found.active) ? found.active : "standard", saved, projects }
}

// Every preset shown: the built-ins (edited or not) in order, then the owner's own.
export function allPresets(state: PresetsState, builtIns: Record<BuiltInId, Record<Role, PresetPick>>): Preset[] {
  const own = BUILT_IN_IDS.map((id): Preset => {
    const stock: Preset = { id, ...BUILT_IN_TEXT[id], builtIn: true, roles: builtIns[id] }
    const saved = state.saved.find((one) => one.id === id)
    if (!saved) return stock
    const edited = saved.name !== stock.name || saved.what !== stock.what || saved.research !== undefined || ROLES.some((role) => !samePick(saved.roles[role], stock.roles[role]))
    return { ...saved, edited }
  })
  return [...own, ...state.saved.filter((one) => !one.builtIn)]
}

export function presetFor(state: PresetsState, builtIns: Record<BuiltInId, Record<Role, PresetPick>>, spaceId: string | null): Preset {
  const list = allPresets(state, builtIns)
  const id = (spaceId === null ? undefined : state.projects[spaceId]) ?? state.active
  return list.find((one) => one.id === id) ?? (list[1] as Preset)
}

// A fresh id for a new preset from its name: "night-shift", then "night-shift-2".
export function newPresetId(name: string, taken: readonly string[]): string {
  const base = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "preset"
  const stem = isBuiltInId(base) || base === "active" ? `${base}-own` : base
  let id = stem
  for (let n = 2; taken.includes(id); n++) id = `${stem}-${n}`
  return id
}

// The target for a running agent of a role: the preset's pick laid over where it runs now. A pick with no kind keeps the
// agent's place; model and effort then apply only when the kind has them (has), else its default.
export function targetFor(pick: PresetPick, current: { kind: string; provider: string | null }, has: (kind: string, what: "model" | "effort", id: string) => boolean): { kind: string; provider: string | null; model: string | null; effort: string | null } {
  if (pick.kind !== null) return { kind: pick.kind, provider: pick.provider, model: pick.model, effort: pick.effort }
  const kind = current.kind
  return { kind, provider: current.provider, model: pick.model !== null && current.provider === null && has(kind, "model", pick.model) ? pick.model : null, effort: pick.effort !== null && has(kind, "effort", pick.effort) ? pick.effort : null }
}

// Once, on the first start with presets: each space's role choices become that project's own preset, named after it,
// with no kind (as before: they apply to whatever kind starts). The Got6 preset becomes "My setup": the lead's own saved
// choice and each kind's default for the rest, so no agent starts any differently than before.
export function migrateRoleModels(state: PresetsState, spaces: readonly { id: string; label: string; roles: RoleModels }[], lead: PresetPick): PresetsState {
  let saved = [...state.saved]
  const projects = { ...state.projects }
  let active: string
  const taken = (): string[] => [...BUILT_IN_IDS, ...saved.map((one) => one.id)]
  {
    const id = newPresetId("my setup", taken())
    saved.push({ id, name: "My setup", what: "Your picks from before presets.", builtIn: false, roles: { lead, builder: NO_PICK, reviewer: NO_PICK, quiet: NO_PICK } })
    active = id
  }
  for (const space of spaces) {
    const set = ROLES.filter((role) => space.roles[role] !== undefined)
    if (set.length === 0 || projects[space.id] !== undefined) continue
    const roles = Object.fromEntries(ROLES.map((role) => [role, { ...NO_PICK, model: space.roles[role]?.model ?? null, effort: space.roles[role]?.effort ?? null }])) as Record<Role, PresetPick>
    // The lead runs on the Got6 preset; the project's lead line is kept anyway, so nothing is lost.
    const name = (cleanName(space.label) ?? "Project").slice(0, 40)
    const id = newPresetId(name, taken())
    saved.push({ id, name, what: `${name}'s role choices from before presets.`, builtIn: false, roles })
    projects[space.id] = id
  }
  saved = saved.slice(0, MAX_PRESETS)
  return { active, saved, projects }
}

// What one role line reads; labels come from the caller (place chip, model label).
export const samePick = (a: PresetPick, b: PresetPick): boolean => a.kind === b.kind && a.provider === b.provider && a.model === b.model && a.effort === b.effort

// What a start uses when it names no model or effort: the preset's ids per role (a provider's model is the provider's, so left out).
export function presetRoleModels(preset: Preset): RoleModels {
  const out: RoleModels = {}
  for (const role of ROLES) {
    const pick = preset.roles[role]
    const model = pick.provider === null ? pick.model : null
    if (model !== null || pick.effort !== null) out[role] = { ...(model === null ? {} : { model }), ...(pick.effort === null ? {} : { effort: pick.effort }) }
  }
  return out
}
