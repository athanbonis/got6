import type { Agent, ModelOption } from "../../src/shared/types.js"
import { samePlace, type PlacePick } from "../../src/shared/place.js"
import type { LiveModel, PlaceSwitchResult, PlaceView } from "./placeApi.js"

// The model picker's rules for the page: the chip text, what a pick will do, the model rows and the texts. Pure.

// "Claude · Opus 5.5 · high": where it runs (the provider or account it started on, else its kind), model, effort.
export function placeChipText(agent: Pick<Agent, "account" | "model" | "effort" | "gone">, kindLabel: string | null): string | null {
  if (agent.gone) return kindLabel
  const parts = [agent.account ?? kindLabel, agent.model, agent.effort ?? null].filter((part): part is string => part !== null && part !== undefined && part !== "")
  return parts.length === 0 ? null : parts.join(" · ")
}

// What applying a pick does for a running agent: nothing, the same session, or a move to another place.
export type PickStep = "none" | "same" | "move"

export function pickStep(start: PlacePick, pick: PlacePick): PickStep {
  if (!samePlace(start, pick)) return "move"
  return start.model === pick.model && start.effort === pick.effort ? "none" : "same"
}

export type PickerMode = "agent" | "new" | "default" | "lead"

export function applyText(mode: PickerMode, step: PickStep, busy: boolean, placeLabel: string): string {
  if (mode === "default") return "Save default"
  if (mode === "new") return "Use this"
  if (busy) return "Switch after this turn"
  return step === "move" ? `Switch to ${placeLabel}…` : "Switch"
}

// A model or effort tap on a running, idle agent in the same place applies at once; anything else waits for the button.
export function tapApplies(mode: PickerMode, step: PickStep, busy: boolean): boolean {
  return (mode === "agent" || mode === "lead") && step === "same" && !busy
}

export interface ModelRow {
  id: string
  label: string
  note: string | null
  disabled: boolean
}

const dollars = (n: number): string => (n === 0 ? "free" : `$${n < 1 ? n.toFixed(2).replace(/0$/, "") : String(Math.round(n * 100) / 100)}`)

export function priceText(inM: number | null, outM: number | null): string | null {
  if (inM === null || outM === null) return null
  return inM === 0 && outM === 0 ? "free" : `${dollars(inM)} / ${dollars(outM)}`
}

export const LIVE_SHOWN = 8

// The rows for a place: the kind's own list, the provider's live list (searched, the first few unless all are shown), or
// the entry's one model. The model on now and the picked one always show: one the kind's list lacks (an older model it is
// pinned to) is added at the end, named by known (id to name) or else by its id.
export function modelRows(place: PlaceView, kindModels: readonly ModelOption[], live: readonly LiveModel[] | null, search: string, showAll: boolean, keep: readonly (string | null)[], known: ReadonlyMap<string, string> = new Map()): ModelRow[] {
  if (place.models === "fixed") return (place.fixedModels ?? []).map((id) => ({ id, label: id, note: null, disabled: false }))
  if (place.models === "kind" || live === null) {
    const rows = kindModels.map((option) => ({ id: option.id, label: option.label, note: null, disabled: false }))
    const extra = [...new Set(keep)].filter((id): id is string => id !== null && !kindModels.some((option) => option.id === id))
    return [...rows, ...extra.map((id) => ({ id, label: known.get(id) ?? id, note: null, disabled: false }))]
  }
  const words = search.trim().toLowerCase().split(/\s+/).filter((word) => word !== "")
  const found = live.filter((model) => words.every((word) => model.id.toLowerCase().includes(word) || model.name.toLowerCase().includes(word)))
  const shown = showAll || words.length > 0 ? found : [...found.slice(0, LIVE_SHOWN), ...found.slice(LIVE_SHOWN).filter((model) => keep.includes(model.id))]
  return shown.map((model) => ({ id: model.id, label: model.id, note: model.usable ? priceText(model.inM, model.outM) : "Not offered for your key", disabled: !model.usable }))
}

export function blockedText(place: PlaceView): { text: string; fix: string } | null {
  if (place.state === "ready") return null
  if (place.state === "signed-out") return { text: `${place.label} isn't signed in. Sign in once and it shows here as ready.`, fix: "Sign in" }
  if (place.state === "not-installed") return { text: `${place.label} isn't installed on this computer. Setup shows how to install it.`, fix: "Open Setup" }
  if (place.state === "off") return { text: `${place.label} is off. Turn it on and add its key once, in Settings.`, fix: "Set up" }
  return { text: `${place.label} isn't set up yet. It needs its key or address once, in Settings.`, fix: "Set up" }
}

export function placeBadge(place: PlaceView): string | null {
  if (place.state === "ready") return null
  return place.state === "signed-out" ? "Not signed in" : place.state === "not-installed" ? "Not installed" : "Not set up"
}

export function checkedText(now: number, at: number): string {
  const minutes = Math.max(0, Math.round((now - at) / 60_000))
  return minutes < 1 ? "checked just now" : minutes < 90 ? `checked ${minutes} min ago` : `checked ${Math.round(minutes / 60)} h ago`
}

export function placeSwitchErrorText(name: string, result: Extract<PlaceSwitchResult, { ok: false }>): string {
  if (result.note !== null) return result.note
  switch (result.error) {
    case "agent_busy":
      return `${name} is working. Pick "Switch after this turn", or try again when it's idle.`
    case "changed":
      return `That agent changed since you opened this. Close and try again.`
    case "already":
      return `${name} is already handing over. Try again when it's done.`
    case "bad_model":
    case "bad_effort":
      return `That model or effort isn't offered there.`
    case "network":
      return "Got6 didn't answer. Nothing changed."
    default:
      return `The switch didn't go through. ${name} stays where it was.`
  }
}

// The confirm before a move: what happens, in a few plain lines.
export function moveConfirmText(name: string, to: PlaceView, lead: boolean): string[] {
  return [
    lead ? `The lead starts a fresh session on ${to.label}. It writes a handover note first, so it picks up where it left off.` : `${name} starts a fresh session on ${to.label} with a handover note. If it ran there before, it goes back to that session instead.`,
    "Same folder and branch. The old session is kept.",
    to.detail + ".",
  ]
}

// A new agent starts only on a listed model or effort; anything else (a live model) is left to the place's default.
export function newAgentPick(pick: PlacePick, models: readonly ModelOption[], efforts: readonly ModelOption[]): PlacePick {
  return {
    kind: pick.kind,
    provider: pick.provider,
    model: models.some((option) => option.id === pick.model) ? pick.model : null,
    effort: efforts.some((option) => option.id === pick.effort) ? pick.effort : null,
  }
}

// "Claude login · Opus 5.5 · high" for a pick not yet running; the place's chip name, then the labels picked.
export function placeLabelOf(places: readonly PlaceView[], pick: PlacePick, models: readonly ModelOption[], efforts: readonly ModelOption[]): string {
  const place = places.find((one) => samePlace(one, pick))
  const model = models.find((option) => option.id === pick.model)?.label ?? null
  const effort = efforts.find((option) => option.id === pick.effort)?.label ?? null
  return [place?.chip ?? pick.kind, model ?? "Default", effort].filter((part): part is string => part !== null).join(" · ")
}

// A project default names a provider or none: the API places, and one login place for "none".
export function defaultPlaces(places: readonly PlaceView[]): PlaceView[] {
  const login = places.find((place) => place.provider === null)
  return [...(login === undefined ? [] : [{ ...login, label: "Normal login", chip: "Normal login" }]), ...places.filter((place) => place.provider !== null)]
}

export function defaultStart(places: readonly PlaceView[], provider: string | null): PlacePick {
  const place = places.find((one) => one.provider === provider) ?? places[0]
  return { kind: place?.kind ?? "claude", provider: place?.provider ?? null, model: null, effort: null }
}
