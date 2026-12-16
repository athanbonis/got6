// API providers for the Claude kind (beta): env changes to the same `claude -p` run, never a new agent kind.
// Sources: https://openrouter.ai/docs/guides/guides/claude-code-integration, https://code.claude.com/docs/en/amazon-bedrock,
// https://code.claude.com/docs/en/llm-gateway-connect. Not tried on a real install.
// A key is read from the environment variable the owner names, at the start of a run, and goes only into that run's
// process environment. Nothing here stores, logs or returns a key.

export type ProviderId = "openrouter" | "bedrock" | "custom"
export const PROVIDER_IDS: readonly ProviderId[] = ["openrouter", "bedrock", "custom"]
export const PROVIDER_LABELS: Readonly<Record<ProviderId, string>> = { openrouter: "OpenRouter", bedrock: "Amazon Bedrock", custom: "Custom endpoint" }

// The providers Setup offers as choices, in its order. Bedrock signs in with AWS, not a key, so it is not one.
export const SETUP_PROVIDER_IDS: readonly ProviderId[] = ["openrouter", "custom"]

// What is saved: names and addresses only. keyEnv is the NAME of an environment variable.
export interface ProviderConfig {
  enabled: boolean
  keyEnv: string
  baseUrl: string
  region: string
  profile: string
  model: string
}
export const EMPTY_PROVIDER: ProviderConfig = { enabled: false, keyEnv: "", baseUrl: "", region: "", profile: "", model: "" }

export function isProviderId(value: unknown): value is ProviderId {
  return typeof value === "string" && PROVIDER_IDS.some((id) => id === value)
}

const OPENROUTER_URL = "https://openrouter.ai/api"
const ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/
const REGION = /^[a-z]{2}(-[a-z]+)+-\d{1,2}$/
const PROFILE = /^[A-Za-z0-9_.-]{1,128}$/
const MODEL = /^[A-Za-z0-9_.:/[\]~@-]{1,200}$/
const MAX_KEY = 4096

export function checkEnvName(value: unknown): string | null {
  const name = typeof value === "string" ? value.trim() : ""
  // Never one of Got6's own variables: those hold its secrets.
  return ENV_NAME.test(name) && !/^GOT6_/i.test(name) ? name : null
}

// https, or http for 127.0.0.1 and localhost only; no login in the address, no query or fragment.
export function checkEndpointUrl(value: unknown): string | null {
  if (typeof value !== "string") return null
  let url: URL
  try {
    url = new URL(value.trim())
  } catch {
    return null
  }
  const local = url.hostname === "127.0.0.1" || url.hostname === "localhost"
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
export function checkProviderConfig(_id: ProviderId, value: unknown, base: ProviderConfig = EMPTY_PROVIDER): ProviderConfig | null {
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

// What a saved config still lacks to start, from names and addresses only (no key value is read).
export function providerGaps(id: ProviderId, config: ProviderConfig): ("address" | "key-name")[] {
  const gaps: ("address" | "key-name")[] = []
  if (id === "custom" && config.baseUrl === "") gaps.push("address")
  if (id !== "bedrock" && config.keyEnv === "") gaps.push("key-name")
  return gaps
}

export type ProviderStart = { ok: true; env: Record<string, string>; secret: string | null } | { ok: false; note: string }

const refuse = (note: string): ProviderStart => ({ ok: false, note })

// The key from the named variable: null when nothing usable is there. A value with a control character is refused.
function readKey(name: string, env: Readonly<Record<string, string | undefined>>): string | null {
  const value = (env[name] ?? "").trim()
  return value === "" || value.length > MAX_KEY || [...value].some((ch) => ch.charCodeAt(0) < 32 || ch.charCodeAt(0) === 127) ? null : value
}

function modelEnv(model: string): Record<string, string> {
  if (model === "") return {}
  return { ANTHROPIC_DEFAULT_OPUS_MODEL: model, ANTHROPIC_DEFAULT_SONNET_MODEL: model, ANTHROPIC_DEFAULT_HAIKU_MODEL: model, CLAUDE_CODE_SUBAGENT_MODEL: model }
}

// The environment one run gets for a provider, or a plain note on why it cannot start. Never falls back to the owner's login.
export function providerStartEnv(id: ProviderId, config: ProviderConfig, parentEnv: Readonly<Record<string, string | undefined>>): ProviderStart {
  const label = PROVIDER_LABELS[id]
  if (!config.enabled) return refuse(`${label} is off in Settings. Turn it on, or pick another login for this agent.`)
  const named = config.keyEnv !== ""
  const key = named ? readKey(config.keyEnv, parentEnv) : null
  const keyMissing = `${label} needs its key in the environment variable ${config.keyEnv}, and it is empty or not set where Got6 started.`
  if (id === "bedrock") {
    if (config.region === "") return refuse("Amazon Bedrock needs a region in Settings.")
    if (named && key === null) return refuse(keyMissing)
    const env: Record<string, string> = { CLAUDE_CODE_USE_BEDROCK: "1", AWS_REGION: config.region, ...(config.profile === "" ? {} : { AWS_PROFILE: config.profile }), ANTHROPIC_API_KEY: "", ANTHROPIC_AUTH_TOKEN: "", ...modelEnv(config.model) }
    if (key !== null) env.AWS_BEARER_TOKEN_BEDROCK = key
    return { ok: true, env, secret: key }
  }
  const baseUrl = id === "openrouter" ? OPENROUTER_URL : config.baseUrl
  if (baseUrl === "") return refuse(`${label} needs an address in Settings.`)
  if (!named) return refuse(`${label} needs the name of the environment variable that holds its key.`)
  if (key === null) return refuse(keyMissing)
  // The empty API key stops a saved claude.ai login from being used and billed by mistake.
  const env: Record<string, string> = { ANTHROPIC_BASE_URL: baseUrl, ANTHROPIC_AUTH_TOKEN: key, ANTHROPIC_API_KEY: "", CLAUDE_CODE_DISABLE_EXPERIMENTAL_BETAS: "1", CLAUDE_CODE_USE_BEDROCK: "", ...modelEnv(config.model) }
  return { ok: true, env, secret: key }
}
