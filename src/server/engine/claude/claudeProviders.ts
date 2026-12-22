// API providers for the Claude kind (beta): env changes to the same `claude -p` run, never a new agent kind.
// Sources: https://openrouter.ai/docs/guides/guides/claude-code-integration, https://code.claude.com/docs/en/amazon-bedrock,
// https://code.claude.com/docs/en/llm-gateway-connect. Not tried on a real install.
// A key is a pasted one (kept by the store in its own file) or the one in the environment variable the owner names; either
// goes only into that run's process environment. Nothing here stores, logs or returns a key.

import { isHomeNetworkHost } from "../../../shared/homeNetwork.js"

export type ProviderType = "openrouter" | "bedrock" | "anthropic-compatible" | "local"
export const PROVIDER_TYPES: readonly ProviderType[] = ["openrouter", "bedrock", "anthropic-compatible", "local"]
// Not offered in the pickers until tried on a real install (owner, 2026-12-20). A saved entry still runs.
export const providerHidden = (type: ProviderType): boolean => type === "bedrock"
export const PROVIDER_TYPE_LABELS: Readonly<Record<ProviderType, string>> = { openrouter: "OpenRouter", bedrock: "Amazon Bedrock", "anthropic-compatible": "Anthropic-compatible address", local: "Local (Ollama, LM Studio, llama.cpp)" }

// An entry's id: generated for a new one; the three first ones keep theirs. Only the format is checked, so a pin to an id that
// is gone stays a pin (and refuses to start) instead of being dropped.
export type ProviderId = string
const ID_FORMAT = /^[a-z0-9][a-z0-9_-]{0,63}$/
export const isProviderId = (value: unknown): value is ProviderId => typeof value === "string" && ID_FORMAT.test(value)

// The three entries older versions had, by their fixed ids: they keep them so every pin keeps working.
export const OLD_PROVIDER_IDS: readonly ProviderId[] = ["openrouter", "bedrock", "custom"]
export const OLD_PROVIDER: Readonly<Record<string, { type: ProviderType; label: string }>> = {
  openrouter: { type: "openrouter", label: "OpenRouter" },
  bedrock: { type: "bedrock", label: "Amazon Bedrock" },
  custom: { type: "anthropic-compatible", label: "Your own API" },
}

export const LOCAL_DEFAULT_URL = "http://127.0.0.1:11434"
export const MAX_LABEL = 60

// A name for an entry: one line of plain text.
export function checkLabel(value: unknown): string | null {
  const text = typeof value === "string" ? value.replace(/\s+/g, " ").trim() : ""
  return text !== "" && text.length <= MAX_LABEL && ![...text].some((ch) => ch.charCodeAt(0) < 32 || ch.charCodeAt(0) === 127) ? text : null
}

// What a new entry of the type is called until the owner renames it.
export const defaultLabel = (type: ProviderType): string => (type === "anthropic-compatible" ? "Anthropic-compatible" : type === "local" ? "Local model" : PROVIDER_TYPE_LABELS[type])

// A saved entry: what it is and its settings. keyEnv is the NAME of an environment variable. A pasted key is not here.
export interface ProviderConfig {
  enabled: boolean
  keyEnv: string
  baseUrl: string
  region: string
  profile: string
  model: string
}
export const EMPTY_PROVIDER: ProviderConfig = { enabled: false, keyEnv: "", baseUrl: "", region: "", profile: "", model: "" }

export interface ProviderEntry {
  id: ProviderId
  label: string
  type: ProviderType
  config: ProviderConfig
}

export function isProviderType(value: unknown): value is ProviderType {
  return typeof value === "string" && PROVIDER_TYPES.some((type) => type === value)
}

const OPENROUTER_URL = "https://openrouter.ai/api"
const ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/
const REGION = /^[a-z]{2}(-[a-z]+)+-\d{1,2}$/
const PROFILE = /^[A-Za-z0-9_.-]{1,128}$/
const MODEL = /^[A-Za-z0-9_.:/[\]~@-]{1,200}$/
const MAX_KEY = 4096
const MIN_KEY = 4

export function checkEnvName(value: unknown): string | null {
  const name = typeof value === "string" ? value.trim() : ""
  // Never one of Got6's own variables: those hold its secrets.
  return ENV_NAME.test(name) && !/^GOT6_/i.test(name) ? name : null
}

// https, or http for this computer and home networks only (isHomeNetworkHost); no login in the address, no query or fragment.
export function checkEndpointUrl(value: unknown): string | null {
  if (typeof value !== "string") return null
  let url: URL
  try {
    url = new URL(value.trim())
  } catch {
    return null
  }
  const local = isHomeNetworkHost(url.hostname)
  if (url.protocol !== "https:" && !(url.protocol === "http:" && local)) return null
  if (url.hostname === "" || url.username !== "" || url.password !== "" || url.search !== "" || url.hash !== "") return null
  return `${url.origin}${url.pathname.replace(/\/+$/, "")}`
}

// A model id as a provider names it; null when it is not one.
export function checkModelId(value: unknown): string | null {
  const text = typeof value === "string" ? value.trim() : ""
  return MODEL.test(text) ? text : null
}

type TextField = Exclude<keyof ProviderConfig, "enabled">

// A saved config from a request body: only the known fields; an empty text clears a field. Null when any field is bad.
export function checkProviderConfig(value: unknown, base: ProviderConfig = EMPTY_PROVIDER): ProviderConfig | null {
  if (typeof value !== "object" || value === null) return null
  const body: Record<string, unknown> = { ...value }
  const next: ProviderConfig = { ...base }
  if ("enabled" in body) {
    if (typeof body.enabled !== "boolean") return null
    next.enabled = body.enabled
  }
  const fields: [TextField, (v: string) => string | null][] = [
    ["keyEnv", checkEnvName],
    ["baseUrl", checkEndpointUrl],
    ["region", (v) => (REGION.test(v) ? v : null)],
    ["profile", (v) => (PROFILE.test(v) ? v : null)],
    ["model", (v) => (MODEL.test(v) ? v : null)],
  ]
  for (const [field, check] of fields) {
    if (!(field in body)) continue
    const raw = body[field]
    if (typeof raw !== "string") return null
    const text = raw.trim()
    const checked = text === "" ? "" : check(text)
    if (checked === null) return null
    next[field] = checked
  }
  return next
}

// A key value, pasted or read from the environment: trimmed, 4 to 4096 characters, no control character, no space inside.
// Null when it is not one (never says why with the value in it).
export function checkKeyValue(value: unknown): string | null {
  const text = typeof value === "string" ? value.trim() : ""
  return text.length < MIN_KEY || text.length > MAX_KEY || [...text].some((ch) => ch.charCodeAt(0) <= 32 || ch.charCodeAt(0) === 127) ? null : text
}

// The last 4 characters of a key, to tell two keys apart; nothing for a short one, where 4 would give away too much.
export function keyEnding(key: string): string | null {
  return key.length < 12 ? null : key.slice(-4)
}

// What decides where a pasted key may go: the type and the address (and the region, for AWS). When it changes, the key is dropped.
export const keyBinding = (type: ProviderType, config: Pick<ProviderConfig, "baseUrl" | "region">): string => JSON.stringify([type, type === "openrouter" ? "" : config.baseUrl, type === "bedrock" ? config.region : ""])

export type ProviderGap = "address" | "key" | "model"

// What a saved entry still lacks to start, from names and addresses only (no key value is read). keySet: a key was pasted.
export function providerGaps(type: ProviderType, config: ProviderConfig, keySet: boolean): ProviderGap[] {
  const gaps: ProviderGap[] = []
  if ((type === "anthropic-compatible" || type === "local") && config.baseUrl === "") gaps.push("address")
  if ((type === "openrouter" || type === "anthropic-compatible") && config.keyEnv === "" && !keySet) gaps.push("key")
  if (type === "local" && config.model === "") gaps.push("model")
  return gaps
}

export type ProviderStart = { ok: true; env: Record<string, string>; secret: string | null } | { ok: false; note: string }

const refuse = (note: string): ProviderStart => ({ ok: false, note })

// The key from the named variable: null when nothing usable is there.
function readKey(name: string, env: Readonly<Record<string, string | undefined>>): string | null {
  return checkKeyValue(env[name] ?? "")
}

function modelEnv(model: string): Record<string, string> {
  if (model === "") return {}
  return { ANTHROPIC_DEFAULT_OPUS_MODEL: model, ANTHROPIC_DEFAULT_SONNET_MODEL: model, ANTHROPIC_DEFAULT_HAIKU_MODEL: model, CLAUDE_CODE_SUBAGENT_MODEL: model }
}

// A local server wants no key, but Claude Code wants a token, and with none it would use the saved claude.ai login. This stands in.
// It is not a secret, so it is never in a redaction list.
export const LOCAL_PLACEHOLDER_TOKEN = "got6-local-no-key"

// The environment one run gets for an entry, or a plain note on why it cannot start. Never falls back to the owner's login.
// pasted: the key saved for this entry, or null. It wins over the named variable.
export function providerStartEnv(entry: Pick<ProviderEntry, "label" | "type" | "config">, parentEnv: Readonly<Record<string, string | undefined>>, pasted: string | null = null): ProviderStart {
  const { label, type, config } = entry
  if (!config.enabled) return refuse(`${label} is off in Settings. Turn it on, or pick another login for this agent.`)
  const named = config.keyEnv !== ""
  const key = pasted ?? (named ? readKey(config.keyEnv, parentEnv) : null)
  const keyMissing = `${label} needs its key in the environment variable ${config.keyEnv}, and it is empty or not set where Got6 started.`
  if (type === "bedrock") {
    if (config.region === "") return refuse(`${label} needs a region in Settings.`)
    if (pasted === null && named && key === null) return refuse(keyMissing)
    const env: Record<string, string> = { CLAUDE_CODE_USE_BEDROCK: "1", AWS_REGION: config.region, ...(config.profile === "" ? {} : { AWS_PROFILE: config.profile }), ANTHROPIC_API_KEY: "", ANTHROPIC_AUTH_TOKEN: "", ...modelEnv(config.model) }
    if (key !== null) env.AWS_BEARER_TOKEN_BEDROCK = key
    return { ok: true, env, secret: key }
  }
  const baseUrl = type === "openrouter" ? OPENROUTER_URL : config.baseUrl
  if (baseUrl === "") return refuse(`${label} needs an address in Settings.`)
  // The empty API key stops a saved claude.ai login from being used and billed by mistake.
  const base: Record<string, string> = { ANTHROPIC_BASE_URL: baseUrl, ANTHROPIC_API_KEY: "", CLAUDE_CODE_DISABLE_EXPERIMENTAL_BETAS: "1", CLAUDE_CODE_USE_BEDROCK: "" }
  if (type === "local") {
    if (config.model === "") return refuse(`${label} needs a model. Pick one in Settings.`)
    // A named variable that is empty still refuses: the owner meant a key.
    if (key === null && named) return refuse(keyMissing)
    return { ok: true, env: { ...base, ANTHROPIC_AUTH_TOKEN: key ?? LOCAL_PLACEHOLDER_TOKEN, ...modelEnv(config.model) }, secret: key }
  }
  if (key === null) return refuse(named ? keyMissing : `${label} needs a key. Paste one in Settings, or name the environment variable that holds it.`)
  return { ok: true, env: { ...base, ANTHROPIC_AUTH_TOKEN: key, ...modelEnv(config.model) }, secret: key }
}

// How each type reads in the model picker's "where it runs": its name, the chip's first word and who pays.
export const PROVIDER_PLACE: Readonly<Record<ProviderType, { label: string; chip: string; bill: string }>> = {
  openrouter: { label: "OpenRouter", chip: "OpenRouter", bill: "billed to your OpenRouter key, per token" },
  "anthropic-compatible": { label: "Own API key", chip: "Own API", bill: "billed to your API key, per token" },
  local: { label: "Local", chip: "Local", bill: "on this computer, no bill" },
  bedrock: { label: "Bedrock", chip: "Bedrock", bill: "billed to your cloud account" },
}
