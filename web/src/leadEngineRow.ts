import { isRecord } from "../../src/shared/guards.js"

// The "What runs the lead" row in Settings, Lead. Pure: turns what the server says into the options and the lines. Every
// status word comes from the server's data (canLead, ready, login, effective, providers); nothing here is per agent kind.

export interface LeadChoiceView {
  kind: string
  provider: string | null
  label: string
  canLead: boolean
  ready: boolean
  login: boolean | null
  // Its lead runs held: no commands, no edits.
  held: boolean
}
export interface LeadEngineChoiceView {
  kind: string
  provider: string | null
  model: string | null
}
export interface LeadProviderView {
  id: string
  label: string
  enabled: boolean
  ready: boolean
}
export type LeadEffective = { ok: true; kind: string; provider: string | null; model: string | null; automatic: boolean } | { ok: false; error: string }
export interface LeadEngineView {
  choice: LeadEngineChoiceView | null
  effective: LeadEffective
  choices: LeadChoiceView[]
  providers: LeadProviderView[]
  // What "Lead uses my connectors" does for what runs the lead now; null when not told.
  connectors: string | null
}

const text = (value: unknown): string | null => (typeof value === "string" ? value : null)

function parseChoice(value: unknown): LeadChoiceView | null {
  if (!isRecord(value)) return null
  const { kind, label, canLead, ready } = value
  if (typeof kind !== "string" || typeof label !== "string" || typeof canLead !== "boolean" || typeof ready !== "boolean") return null
  return { kind, provider: text(value.provider), label, canLead, ready, login: typeof value.login === "boolean" ? value.login : null, held: value.held === true }
}

function parseProvider(value: unknown): LeadProviderView | null {
  if (!isRecord(value) || typeof value.id !== "string" || typeof value.label !== "string" || typeof value.enabled !== "boolean" || typeof value.ready !== "boolean") return null
  return { id: value.id, label: value.label, enabled: value.enabled, ready: value.ready }
}

function parseEffective(value: unknown): LeadEffective | null {
  if (!isRecord(value)) return null
  if (value.ok === false) return typeof value.error === "string" ? { ok: false, error: value.error } : null
  const run = value.run
  if (value.ok !== true || !isRecord(run) || typeof run.kind !== "string") return null
  return { ok: true, kind: run.kind, provider: text(run.provider), model: text(run.model), automatic: run.automatic === true }
}

export function parseLeadEngineView(value: unknown): LeadEngineView | null {
  if (!isRecord(value) || !Array.isArray(value.choices) || !Array.isArray(value.providers)) return null
  const effective = parseEffective(value.effective)
  const choices = value.choices.map(parseChoice)
  const providers = value.providers.map(parseProvider)
  if (effective === null || choices.some((one) => one === null) || providers.some((one) => one === null)) return null
  let choice: LeadEngineChoiceView | null = null
  if (value.choice !== null) {
    if (!isRecord(value.choice) || typeof value.choice.kind !== "string") return null
    choice = { kind: value.choice.kind, provider: text(value.choice.provider), model: text(value.choice.model) }
  }
  return { choice, effective, choices: choices.flatMap((one) => (one === null ? [] : [one])), providers: providers.flatMap((one) => (one === null ? [] : [one])), connectors: text(value.connectors) }
}

// The connectors row's note: for what runs the lead now when the server says, else its own.
export function connectorsRowNote(own: string, view: LeadEngineView | null): string {
  return view?.connectors ?? own
}

// The body for PUT /api/lead-desk/engine. A model is kept only when the same provider is picked again.
export type LeadEngineBody = { auto: true } | { kind: string; provider: string | null; model: string | null }

export interface LeadOption {
  id: string
  label: string
  status: string
  bad: boolean
  disabled: boolean
  selected: boolean
  body: LeadEngineBody
}

export interface LeadRowModel {
  options: LeadOption[]
  problem: string | null
  readOnly: boolean
}

const AUTO_ID = "auto"
export const optionId = (choice: Pick<LeadChoiceView, "kind" | "provider">): string => `${choice.kind}/${choice.provider ?? ""}`

function sameChoice(chosen: LeadEngineChoiceView | null, choice: LeadChoiceView): boolean {
  return chosen !== null && chosen.kind === choice.kind && chosen.provider === choice.provider
}

function kindLabel(view: LeadEngineView, kind: string): string {
  return view.choices.find((one) => one.kind === kind && one.provider === null)?.label ?? kind
}

// Automatic never picks a provider, so it is the first own-login row that could start.
function automaticLabel(view: LeadEngineView): string {
  if (view.effective.ok && view.effective.automatic) return `now: ${kindLabel(view, view.effective.kind)}`
  const first = view.choices.find((one) => one.provider === null && one.canLead && one.ready)
  return first === undefined ? "uses the first signed-in agent" : `would use ${first.label}`
}

function status(view: LeadEngineView, choice: LeadChoiceView, selected: boolean): { text: string; bad: boolean; disabled: boolean } {
  if (!choice.canLead) return { text: "can't lead yet", bad: true, disabled: true }
  if (choice.provider === null) {
    if (choice.login === false) return { text: choice.held ? "not signed in, asks before most commands, no edits" : "not signed in", bad: true, disabled: false }
    if (!choice.ready) return { text: "not installed", bad: true, disabled: true }
    const base = choice.login === true ? "signed in" : "installed"
    return { text: choice.held ? `${base}, asks before most commands, no edits` : base, bad: false, disabled: false }
  }
  const provider = view.providers.find((one) => one.id === choice.provider)
  if (provider === undefined || !provider.enabled) return { text: "turned off", bad: true, disabled: !selected }
  const model = selected && view.choice?.model != null ? `, model ${view.choice.model}` : ""
  const base = kindLabel(view, choice.kind)
  if (!provider.ready) return { text: `${base}, no key found${model}`, bad: true, disabled: false }
  return { text: `${base}, key found${model}`, bad: false, disabled: false }
}

export function leadProblem(view: LeadEngineView): string | null {
  const { effective } = view
  if (!effective.ok) {
    if (effective.error === "no_lead_kind") return "No agent that can lead is installed, so the lead won't start."
    return view.choice === null ? "The saved choice can't be read, so the lead won't start. Pick one above." : "The saved choice can't lead, so the lead won't start. Pick one above."
  }
  if (effective.automatic) return null
  const picked = view.choices.find((one) => one.kind === effective.kind && one.provider === effective.provider)
  if (picked === undefined) return effective.provider !== null && !view.providers.some((one) => one.id === effective.provider) ? "The lead won't start: the API it was set to use was removed. Pick another choice above." : null
  if (picked.provider === null) {
    if (picked.login === false) return `The lead won't start: ${picked.label} is not signed in. Sign in or pick another choice.`
    return picked.ready ? null : `The lead won't start: ${picked.label} is not installed. Install it or pick another choice.`
  }
  const provider = view.providers.find((one) => one.id === picked.provider)
  if (provider === undefined || !provider.enabled) return `The lead won't start: ${picked.label} is turned off. Turn it on under Agents, Providers, or pick another choice.`
  if (!provider.ready) return `The lead won't start: ${picked.label} has no key. The variable you named is empty or missing. Fix the key or pick another choice.`
  return null
}

export function leadRowModel(view: LeadEngineView, readOnly: boolean): LeadRowModel {
  const damaged = !view.effective.ok && view.choice === null
  const auto: LeadOption = { id: AUTO_ID, label: "Automatic", status: automaticLabel(view), bad: false, disabled: readOnly, selected: view.choice === null && !damaged, body: { auto: true } }
  const rest = view.choices.map((choice): LeadOption => {
    const selected = sameChoice(view.choice, choice)
    const state = status(view, choice, selected)
    const body = { kind: choice.kind, provider: choice.provider, model: selected ? view.choice?.model ?? null : null }
    return { id: optionId(choice), label: choice.label, status: state.text, bad: state.bad, disabled: readOnly || state.disabled, selected, body }
  })
  return { options: [auto, ...rest], problem: leadProblem(view), readOnly }
}

export const LEAD_ENGINE_NAME = "What runs the lead"
export const LEAD_ENGINE_NOTE = "Automatic uses the first agent that is signed in. An API key is used only when you pick it here."
export const LEAD_ENGINE_LATER = "A change takes effect at the lead's next fresh start."
export const LEAD_ENGINE_LOAD_FAILED = "Could not load this. Try again."
// Nothing while it loads the first time; after a failed load the row stays with a retry.
export function leadEngineStage(view: LeadEngineView | null, tried: boolean): "loading" | "failed" | "ready" {
  return view !== null ? "ready" : tried ? "failed" : "loading"
}
export const LEAD_ENGINE_READ_ONLY = "Change it on the computer"

export function leadEngineSaveText(error: string): string {
  if (error === "off") return "That provider is turned off. Turn it on under Agents, Providers."
  if (error === "refused") return "This device can't do that. Do it on the computer."
  return "Could not save. Try again."
}
