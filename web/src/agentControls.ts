import { canRestart } from "../../src/shared/agentIdle.js"
import { isRecord } from "../../src/shared/guards.js"
import { ACCESS_TEXT, accessErrorOf, isAccessError, type AccessError } from "./access.js"
import { SUPPORTED_AGENT_TYPES, type Agent, type Message, type ModelOption } from "../../src/shared/types.js"
import { sameSession } from "./agentRename.js"
import { STANDUP_BUSY_TEXT, isStandupBusy } from "./standup.js"
import type { MenuEntry } from "./menuItems.js"

export type SwitchError = "not_found" | "unsupported" | "failed" | AccessError
export type SwitchResult = { ok: true } | { ok: false; error: SwitchError }

export const delegateLabel = "Delegate to sub-agents"
export const mineLabel = "Mine: the lead may only read it"

export function mineMenuItems(agent: Agent, engineUp: boolean): MenuEntry<"mine">[] {
  if (!engineUp || agent.gone || agent.deskLead === true) return []
  return [{ id: "mine", label: agent.mine === true ? "Let the lead send to it" : "Mark as mine (lead reads only)", icon: "check", danger: false }]
}

export function mineErrorText(name: string, error: SwitchError): string {
  return isAccessError(error) ? ACCESS_TEXT[error] : `Could not change "mine" for ${name}${error === "not_found" ? ": it has ended." : ". Try again."}`
}

export function canSwitch(agent: Agent, engineUp: boolean): boolean {
  return engineUp && !agent.gone && SUPPORTED_AGENT_TYPES.includes(agent.agentType)
}

export function delegateMenuItems(agent: Agent, engineUp: boolean): MenuEntry<"delegate">[] {
  if (!canSwitch(agent, engineUp)) return []
  return [{ id: "delegate", label: agent.delegate ? "Turn off delegate" : "Turn on delegate", icon: "delegate", danger: false }]
}

const DELEGATE_ERRORS: Record<Exclude<SwitchError, AccessError>, string> = {
  not_found: ": it has ended.",
  unsupported: ": this agent type has no sub-agents.",
  failed: ". Try again.",
}

export function delegateErrorText(name: string, error: SwitchError): string {
  return isAccessError(error) ? ACCESS_TEXT[error] : `Could not change delegate for ${name}${DELEGATE_ERRORS[error]}`
}

export function switchErrorFrom(status: number): SwitchError {
  const access = accessErrorOf(status)
  if (access !== null) return access
  if (status === 404) return "not_found"
  return status === 422 ? "unsupported" : "failed"
}

const NO_MODELS: readonly ModelOption[] = []

export function modelsFor(models: Readonly<Record<string, readonly ModelOption[]>>, agentType: string): readonly ModelOption[] {
  return models[agentType] ?? NO_MODELS
}

// An agent type the server gives no label for shows no kind.
export function kindLabel(kinds: Readonly<Record<string, string>>, agentType: string): string | null {
  const label: unknown = kinds[agentType]
  return typeof label === "string" && label !== "" ? label : null
}

// One tag: the kind word and the model, "Claude Opus"; a model that already names the kind stands alone.
export function agentTagText(kind: string | null, model: string | null): string | null {
  if (model === null) return kind
  if (kind === null || model.toLowerCase().startsWith(kind.toLowerCase())) return model
  return `${kind} ${model}`
}

// The Details tag: the model only while the message's agent is still the one in the pane.
export function detailsTagText(kind: string | null, message: Message, agent: Agent | undefined): string | null {
  const live = settingsAgentFor(message, agent)
  return agentTagText(kind, live ? modelTag(live) : null)
}

// The model, with the effort Got6 set: "Opus · high". The agent never reports its effort.
export function modelTag(agent: Agent): string | null {
  if (agent.gone) return null
  const effort = agent.effort ?? null
  if (effort === null) return agent.model
  return agent.model === null ? `${effort} effort` : `${agent.model} · ${effort}`
}

export type SwitchOffer = { offered: false } | { offered: true; reason: string | null }

export const IDLE_REASON = "Switch when it's idle"

type OptionLists = Readonly<Record<string, readonly ModelOption[]>>

// Running a turn in any sense: a switch or fresh start waits for it to end.
export function switchBusy(agent: Agent): boolean {
  return !canRestart(agent, agent.subagents.length)
}

// Offered where the agent's type has models or effort levels; only while no turn runs, since the switch restarts the agent.
export function switchOffer(agent: Agent, engineUp: boolean, models: OptionLists, efforts: OptionLists = {}): SwitchOffer {
  if (!engineUp || agent.gone || ((models[agent.agentType] ?? []).length === 0 && (efforts[agent.agentType] ?? []).length === 0)) return { offered: false }
  return { offered: true, reason: switchBusy(agent) ? IDLE_REASON : null }
}

export type SwitchMenuEntry = MenuEntry<"switchModel"> & { disabled: boolean; hint: string | null }

export function switchMenuItems(agent: Agent, engineUp: boolean, models: OptionLists, efforts: OptionLists = {}): SwitchMenuEntry[] {
  const offer = switchOffer(agent, engineUp, models, efforts)
  if (!offer.offered) return []
  return [{ id: "switchModel", label: "Switch model…", icon: "switchModel", danger: false, disabled: offer.reason !== null, hint: offer.reason }]
}

// The agent's shown model is a label; null when it matches none of the type's models.
export function currentModelId(agent: Agent, options: readonly ModelOption[]): string | null {
  return options.find((option) => option.label === agent.model)?.id ?? null
}

// The effort is shown by its label; null is the agent's own default.
export function currentEffortId(agent: Agent, options: readonly ModelOption[]): string | null {
  return options.find((option) => option.label === agent.effort)?.id ?? null
}

// A typed choice ("/model Sonnet") as one of the offered ids, by id, label or the label's first word when only one has it;
// null when it names none.
export function presetChoice(typed: string | null | undefined, options: readonly ModelOption[]): string | null {
  const lower = typed?.trim().toLowerCase()
  if (!lower) return null
  const exact = options.find((option) => option.id.toLowerCase() === lower || option.label.toLowerCase() === lower)
  if (exact) return exact.id
  const family = options.filter((option) => option.label.toLowerCase().split(" ")[0] === lower)
  return family.length === 1 ? family[0].id : null
}

// What a typed /model or /effort opens the switch with.
export interface SwitchPreset {
  model?: string
  effort?: string
}

export type SwitchPhase = "choose" | "sending" | "saved"

// What the switch sends: a model left out keeps it; an effort left out keeps it, null goes back to the default.
export interface SwitchChange {
  model?: string
  effort?: string | null
}

export function switchChange(chosen: { model: string | null; effort: string | null }, current: { model: string | null; effort: string | null }): SwitchChange {
  return {
    ...(chosen.model !== null && chosen.model !== current.model ? { model: chosen.model } : {}),
    ...(chosen.effort !== current.effort ? { effort: chosen.effort } : {}),
  }
}

// What the saved line names: "Sonnet and high effort".
export function switchedLabel(change: SwitchChange, models: readonly ModelOption[], efforts: readonly ModelOption[]): string {
  const parts = [
    ...(change.model !== undefined ? [models.find((option) => option.id === change.model)?.label ?? change.model] : []),
    ...(change.effort !== undefined ? [`${efforts.find((option) => option.id === change.effort)?.label ?? "default"} effort`] : []),
  ]
  return parts.join(" and ")
}

export function canSubmitSwitch(change: SwitchChange, phase: SwitchPhase): boolean {
  return phase === "choose" && (change.model !== undefined || change.effort !== undefined)
}

export type ModelError = "busy" | "app_busy" | "standup" | "changed" | "not_found" | "unsupported" | "bad_model" | "bad_effort" | "engine" | "network" | AccessError

export function modelErrorFrom(status: number, body: unknown): ModelError {
  const access = accessErrorOf(status)
  if (access !== null) return access
  const code = isRecord(body) ? body.error : undefined
  if (code === "changed") return "changed"
  if (isStandupBusy(body)) return "standup"
  // The shared guard: a create, rename or end is in flight, not the agent.
  if (code === "busy") return "app_busy"
  if (status === 409) return "busy"
  if (status === 404) return "not_found"
  if (status === 422) return "unsupported"
  if (code === "bad_effort") return "bad_effort"
  return status === 400 ? "bad_model" : "engine"
}

const MODEL_ERRORS: Record<Exclude<ModelError, "busy">, string> = {
  standup: STANDUP_BUSY_TEXT,
  app_busy: "Something else is in progress. Try again in a moment.",
  changed: "That agent changed. Check the list and try again.",
  not_found: "That agent has ended.",
  unsupported: "This agent type cannot switch models.",
  bad_model: "That model is not offered.",
  bad_effort: "That effort level is not offered.",
  engine: "Got6 could not switch the model. Try again.",
  network: "Could not reach Got6. Try again.",
  ...ACCESS_TEXT,
}

export function modelErrorText(name: string, error: ModelError): string {
  return error === "busy" ? `${name} is working. ${IDLE_REASON}.` : MODEL_ERRORS[error]
}

export function freshErrorText(name: string, error: ModelError): string {
  if (error === "busy") return `${name} is working. Start fresh when it's idle.`
  if (error === "engine") return "Got6 could not start a new conversation. Try again."
  if (error === "unsupported") return "This agent type cannot start fresh here."
  return MODEL_ERRORS[error === "bad_model" || error === "bad_effort" ? "engine" : error]
}

export const SWITCH_NOTE = "The agent keeps its conversation; the change takes over from its next message."

export function savedText(name: string, label: string): string {
  return `Saved. ${name} switches to ${label} from its next message.`
}

// A reused pane can hold another agent than the one that wrote the message; its settings are not this message's.
export function settingsAgentFor(message: Message, agent: Agent | undefined): Agent | undefined {
  if (agent === undefined || agent.gone || agent.paneId !== message.paneId) return undefined
  if (agent.name.toLowerCase() !== message.agentName.toLowerCase()) return undefined
  return sameSession(message, agent) ? agent : undefined
}
