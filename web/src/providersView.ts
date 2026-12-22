import { isRecord } from "../../src/shared/guards.js"
import { keyCrossesPlainHttp } from "../../src/shared/homeNetwork.js"

// API providers (beta): the shapes the pages read and the short texts they show. Pure, so they are tested.

export type ProviderType = "openrouter" | "bedrock" | "anthropic-compatible" | "local"

export interface ProviderConfigView {
  enabled: boolean
  keyEnv: string
  baseUrl: string
  region: string
  profile: string
  model: string
}

export interface ProviderItem {
  id: string
  // The owner's name for it, and the name to show in lists (the same, with a number where two share one).
  label: string
  shown: string
  type: ProviderType
  config: ProviderConfigView
  keyPresent: boolean
  keySet: boolean
  // The last 4 characters of a pasted key; null for a short one. Never the key.
  keyEnding: string | null
  usedBy: { spaces: number; agents: number; lead: boolean }
}

export interface ProvidersList {
  providers: ProviderItem[]
  kinds: string[]
}

export const TYPE_NAMES: Readonly<Record<ProviderType, string>> = { openrouter: "OpenRouter", bedrock: "Amazon Bedrock", "anthropic-compatible": "Anthropic-compatible address", local: "Local server" }
export const PROVIDER_TYPES: readonly ProviderType[] = ["openrouter", "anthropic-compatible", "local", "bedrock"]
// Not offered until tried on a real install (owner, 2026-12-20); a saved Bedrock entry still shows, so it can be changed or removed.
export const providerHidden = (type: ProviderType): boolean => type === "bedrock"
export const ADDABLE_TYPES: readonly ProviderType[] = PROVIDER_TYPES.filter((type) => !providerHidden(type))

const isType = (value: unknown): value is ProviderType => typeof value === "string" && value in TYPE_NAMES

function isConfig(value: unknown): value is ProviderConfigView {
  return isRecord(value) && typeof value.enabled === "boolean" && ["keyEnv", "baseUrl", "region", "profile", "model"].every((field) => typeof value[field] === "string")
}

function isItem(value: unknown): value is ProviderItem {
  return isRecord(value) && typeof value.id === "string" && typeof value.label === "string" && typeof value.shown === "string" && isType(value.type) && typeof value.keyPresent === "boolean" && typeof value.keySet === "boolean" && (value.keyEnding === null || typeof value.keyEnding === "string") && isRecord(value.usedBy) && typeof value.usedBy.spaces === "number" && typeof value.usedBy.agents === "number" && typeof value.usedBy.lead === "boolean" && isConfig(value.config)
}

export function isProvidersList(value: unknown): value is ProvidersList {
  return isRecord(value) && Array.isArray(value.providers) && value.providers.every(isItem) && Array.isArray(value.kinds) && value.kinds.every((kind) => typeof kind === "string")
}

export const PROVIDER_ERROR_TEXT: Record<string, string> = {
  bad_value: "Not saved. Use a variable name (not the key itself), an https address (http only for this computer or a home network), a valid region and a short name.",
  bad_key: "That key was not saved. It must be one line with no spaces, 4 to 4096 characters.",
  bad_provider: "That provider is not available.",
  off: "Turn that provider on in Settings first.",
  started: "This agent already started, so its provider is fixed.",
  unsupported: "This agent type cannot use a provider.",
  forbidden: "Not allowed from here.",
  not_found: "That one is not there any more. Reload the page.",
  too_large: "That was too long to save.",
  no_test: "There is nothing to test yet. Save an address first.",
  network: "Could not reach Got6. Try again.",
}

export const providerErrorText = (code: string): string => PROVIDER_ERROR_TEXT[code] ?? "Something went wrong. Try again."

// The providers that are on, when the agent kind can use one.
export function pickableProviders(list: ProvidersList | null, kind: string): ProviderItem[] {
  return list !== null && list.kinds.includes(kind) ? list.providers.filter((item) => item.config.enabled && !providerHidden(item.type)) : []
}

export interface PickOption {
  id: string
  label: string
}

// What a space's picker lists: every entry that is on, and the saved choice too when it is off or gone, named as such, so it
// never looks like the normal login (a start on it will refuse). A hidden type that is on is kept under its own name.
export function pickerOptions(list: ProvidersList | null, chosen: string | null): PickOption[] {
  if (list === null) return chosen === null ? [] : [{ id: chosen, label: "Removed API" }]
  const on = list.providers.filter((item) => item.config.enabled && !providerHidden(item.type)).map((item) => ({ id: item.id, label: item.shown }))
  if (chosen === null || on.some((one) => one.id === chosen)) return on
  const saved = list.providers.find((item) => item.id === chosen)
  return [...on, { id: chosen, label: saved === undefined ? "Removed API" : saved.config.enabled ? saved.shown : `${saved.shown} (off)` }]
}

const CONFIG_FIELDS = ["keyEnv", "baseUrl", "region", "profile", "model"] as const

// Only what the form holds, trimmed; empty text clears a field.
export function providerPatch(fields: Partial<ProviderConfigView & { label: string }>): Partial<ProviderConfigView & { label: string }> {
  const patch: Partial<ProviderConfigView & { label: string }> = {}
  for (const key of [...CONFIG_FIELDS, "label"] as const) {
    const value = fields[key]
    if (value !== undefined) patch[key] = value.trim()
  }
  if (fields.enabled !== undefined) patch.enabled = fields.enabled
  return patch
}

// On, but still missing what it needs to run.
// Why Test cannot run yet, or null when it can. OpenRouter needs no address: the server fills it in. Bedrock has no test.
export function testBlocked(item: ProviderItem): string | null {
  const needsUrl = item.type === "anthropic-compatible" || item.type === "local"
  return needsUrl && item.config.baseUrl === "" ? "Add an address to test." : null
}

export function needsSetup(item: ProviderItem): boolean {
  const { enabled, keyEnv, baseUrl, region, model } = item.config
  if (!enabled) return false
  const hasKey = item.keySet || (keyEnv !== "" && item.keyPresent)
  switch (item.type) {
    case "bedrock": return region === "" || (keyEnv !== "" && !item.keySet && !item.keyPresent)
    case "local": return baseUrl === "" || model === "" || (keyEnv !== "" && !hasKey)
    case "anthropic-compatible": return baseUrl === "" || !hasKey
    case "openrouter": return !hasKey
  }
}

// ---- The form: which boxes an entry of each type has, and what is a change ----

export type FormField = "label" | "baseUrl" | "model" | "region" | "profile" | "keyEnv"

export const LOCAL_URL = "http://127.0.0.1:11434"
export const LOCAL_HINTS: readonly { name: string; url: string }[] = [
  { name: "Ollama", url: LOCAL_URL },
  { name: "LM Studio", url: "http://127.0.0.1:1234" },
  { name: "llama.cpp server", url: "http://127.0.0.1:8080" },
]

export interface FieldSpec {
  key: FormField
  label: string
  hint: string
}

const NAME: FieldSpec = { key: "label", label: "Name", hint: "Shown in the lists" }

// The boxes of a type, in the order they show; the key and its variable name come after them.
export function fieldsFor(type: ProviderType): FieldSpec[] {
  switch (type) {
    case "openrouter": return [NAME, { key: "model", label: "Model", hint: "Optional, e.g. anthropic/claude-sonnet-4.6" }]
    case "bedrock": return [NAME, { key: "region", label: "Region", hint: "e.g. us-east-1" }, { key: "profile", label: "AWS profile", hint: "Optional" }, { key: "model", label: "Model", hint: "Optional model or inference profile id" }]
    case "anthropic-compatible": return [NAME, { key: "baseUrl", label: "Address", hint: "https://..., or http:// on a home network" }, { key: "model", label: "Model", hint: "Optional" }]
    case "local": return [NAME, { key: "baseUrl", label: "Address", hint: LOCAL_URL }, { key: "model", label: "Model", hint: "Required: the model's name on that server" }]
  }
}

export const takesKey = (type: ProviderType): boolean => type !== "bedrock"

export type Draft = Record<FormField, string>

export const draftOf = (item: Pick<ProviderItem, "label" | "config">): Draft => ({ label: item.label, baseUrl: item.config.baseUrl, model: item.config.model, region: item.config.region, profile: item.config.profile, keyEnv: item.config.keyEnv })

// A new entry's boxes: a local one starts on Ollama's address.
export const newDraft = (type: ProviderType): Draft => ({ label: "", baseUrl: type === "local" ? LOCAL_URL : "", model: "", region: "", profile: "", keyEnv: "" })

// What differs from the saved one, trimmed; null when nothing does.
export function changedFields(saved: Draft, draft: Draft): Partial<Draft> | null {
  const changed: Partial<Draft> = {}
  for (const key of Object.keys(saved) as FormField[]) if (draft[key].trim() !== saved[key]) changed[key] = draft[key].trim()
  return Object.keys(changed).length === 0 ? null : changed
}

// A refresh from the server: boxes the owner has not touched follow it, boxes being typed in stay as they are.
export function mergeDraft(before: Draft, draft: Draft, now: Draft): Draft {
  const out = { ...now }
  for (const key of Object.keys(draft) as FormField[]) if (draft[key] !== before[key]) out[key] = draft[key]
  return out
}

// The line under a key box: what is set, in plain words.
export function keyLine(item: ProviderItem): string {
  if (item.keySet) return item.keyEnding === null ? "Key set." : `Key set, ends in ${item.keyEnding}.`
  if (item.config.keyEnv === "") return item.type === "local" ? "No key needed for a local server." : "No key yet."
  return item.keyPresent ? "No key pasted. The named variable has a value." : "No key pasted. The named variable is empty or missing in Got6's environment."
}

export const KEY_RULE = "A key you paste is used first; the variable name is only used when none is pasted."

// "2 spaces and 1 agent use it" for the remove question; empty when nothing does.
export function usedByText(used: ProviderItem["usedBy"]): string {
  const parts = [used.spaces > 0 ? `${used.spaces} ${used.spaces === 1 ? "project" : "projects"}` : null, used.agents > 0 ? `${used.agents} ${used.agents === 1 ? "agent" : "agents"}` : null, used.lead ? "the lead" : null].filter((part) => part !== null)
  if (parts.length === 0) return ""
  return `${parts.length === 1 ? parts[0] : `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`} ${parts.length === 1 && parts[0] !== "the lead" && !parts[0]?.startsWith("1 ") ? "use" : parts.length === 1 && parts[0] === "the lead" ? "uses" : parts.length === 1 && parts[0]?.startsWith("1 ") ? "uses" : "use"} it`
}

export function removeQuestion(item: ProviderItem): string {
  const used = usedByText(item.usedBy)
  return used === "" ? `Remove ${item.shown}? Its saved key is deleted too.` : `Remove ${item.shown}? ${used[0]?.toUpperCase()}${used.slice(1)}, and will refuse to start until you pick another login. Its saved key is deleted too.`
}

// The line under the Test button, from the server's answer.
export interface TestAnswer {
  ok: boolean
  text: string
  models: string[]
}
export function testAnswerOf(value: unknown): TestAnswer | null {
  if (!isRecord(value) || typeof value.ok !== "boolean" || typeof value.text !== "string") return null
  const models = Array.isArray(value.models) ? value.models.filter((one): one is string => typeof one === "string") : []
  return { ok: value.ok, text: value.text, models }
}

// One line when a key would go over plain http to another machine; null otherwise.
export function plainHttpWarning(address: string, hasKey: boolean): string | null {
  return hasKey && keyCrossesPlainHttp(address) ? "The key goes over plain http, unencrypted on your network." : null
}
