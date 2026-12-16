import { isRecord } from "../../src/shared/guards.js"

// API providers (beta): the shapes the pages read and the short texts they show. Pure, so they are tested.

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
  label: string
  config: ProviderConfigView
  keyPresent: boolean
}

export interface ProvidersList {
  providers: ProviderItem[]
  kinds: string[]
}

function isConfig(value: unknown): value is ProviderConfigView {
  return isRecord(value) && typeof value.enabled === "boolean" && ["keyEnv", "baseUrl", "region", "profile", "model"].every((field) => typeof value[field] === "string")
}

function isItem(value: unknown): value is ProviderItem {
  return isRecord(value) && typeof value.id === "string" && typeof value.label === "string" && typeof value.keyPresent === "boolean" && isConfig(value.config)
}

export function isProvidersList(value: unknown): value is ProvidersList {
  return isRecord(value) && Array.isArray(value.providers) && value.providers.every(isItem) && Array.isArray(value.kinds) && value.kinds.every((kind) => typeof kind === "string")
}

export const PROVIDER_ERROR_TEXT: Record<string, string> = {
  bad_value: "Not saved. Use a variable name (not the key itself), an https address (http only for localhost) and a valid region.",
  bad_provider: "That provider is not available.",
  off: "Turn that provider on in Settings first.",
  started: "This agent already started, so its provider is fixed.",
  unsupported: "This agent type cannot use a provider.",
  forbidden: "Not allowed from here.",
  network: "Could not reach Got6. Try again.",
}

export const providerErrorText = (code: string): string => PROVIDER_ERROR_TEXT[code] ?? "Something went wrong. Try again."

// The providers that are on, when the agent kind can use one.
export function pickableProviders(list: ProvidersList | null, kind: string): ProviderItem[] {
  return list !== null && list.kinds.includes(kind) ? list.providers.filter((item) => item.config.enabled) : []
}

// Only what the form holds, trimmed; empty text clears a field.
export function providerPatch(fields: Partial<ProviderConfigView>): Partial<ProviderConfigView> {
  const patch: Partial<ProviderConfigView> = {}
  for (const key of ["keyEnv", "baseUrl", "region", "profile", "model"] as const) {
    const value = fields[key]
    if (value !== undefined) patch[key] = value.trim()
  }
  if (fields.enabled !== undefined) patch.enabled = fields.enabled
  return patch
}

// On, but still missing what it needs to run.
export function needsSetup(item: ProviderItem): boolean {
  const { enabled, keyEnv, baseUrl } = item.config
  if (!enabled) return false
  if (keyEnv !== "" ? !item.keyPresent : item.id !== "bedrock") return true
  return item.id === "custom" && baseUrl === ""
}
