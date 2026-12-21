// OpenRouter's live model list for the model picker: every model with its prices (in / out, US dollars per million tokens),
// and which ones the key may use. Sources: https://openrouter.ai/docs/api/api-reference/models/get-models (public, no key)
// and https://openrouter.ai/docs/api/api-reference/models/list-models-user (the key's own list, after its account's
// provider and privacy settings). The key is only sent in its header, never kept, logged or returned. Never follows a redirect.

import { isRecord } from "../../../shared/guards.js"
import { readCapped, type ProbeFetch } from "../../settings/providerProbe.js"
import { checkModelId } from "./claudeProviders.js"

export const OPENROUTER_MODELS_URL = "https://openrouter.ai/api/v1/models"
export const OPENROUTER_USER_MODELS_URL = "https://openrouter.ai/api/v1/models/user"
const TIMEOUT_MS = 10_000
const MAX_BYTES = 8 * 1024 * 1024
const MAX_MODELS = 2000

export interface LiveModel {
  id: string
  name: string
  // Per million tokens, in US dollars; null when not given.
  inM: number | null
  outM: number | null
  // false: the key's own list leaves it out. true when the key's list could not be read (nothing is greyed out then).
  usable: boolean
}

const perMillion = (value: unknown): number | null => {
  const n = typeof value === "string" ? Number(value) : typeof value === "number" ? value : Number.NaN
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 1_000_000 * 1000) / 1000 : null
}

// The models of a list answer ({data: [{id, name, pricing: {prompt, completion}}]}); null when it is not that shape.
export function liveModelsOf(text: string): Omit<LiveModel, "usable">[] | null {
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    return null
  }
  if (!isRecord(parsed) || !Array.isArray(parsed.data)) return null
  return parsed.data.slice(0, MAX_MODELS).flatMap((item: unknown) => {
    if (!isRecord(item)) return []
    const id = checkModelId(item.id)
    if (id === null) return []
    const name = typeof item.name === "string" && item.name.trim() !== "" ? item.name.trim().slice(0, 120) : id
    const pricing = isRecord(item.pricing) ? item.pricing : {}
    return [{ id, name, inM: perMillion(pricing.prompt), outM: perMillion(pricing.completion) }]
  })
}

async function getText(doFetch: ProbeFetch, url: string, headers: Record<string, string>): Promise<string | null> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS)
  try {
    const response = await doFetch(url, { method: "GET", headers: { accept: "application/json", ...headers }, redirect: "manual", signal: controller.signal })
    if (response.status < 200 || response.status >= 300) return null
    return await readCapped(response.body, MAX_BYTES)
  } catch {
    return null
  } finally {
    clearTimeout(timer)
  }
}

// The whole list, with the key's own list (when there is a key and it answers) deciding what is usable; null when the
// public list cannot be read.
export async function loadOpenRouterModels(key: string | null, doFetch: ProbeFetch): Promise<LiveModel[] | null> {
  const [all, mine] = await Promise.all([getText(doFetch, OPENROUTER_MODELS_URL, {}), key === null ? Promise.resolve(null) : getText(doFetch, OPENROUTER_USER_MODELS_URL, { authorization: `Bearer ${key}` })])
  const models = all === null ? null : liveModelsOf(all)
  if (models === null) return null
  const usable = mine === null ? null : new Set((liveModelsOf(mine) ?? []).map((model) => model.id))
  // A key list that is empty or unreadable greys out nothing: a wrong guess would hide every model.
  const known = usable !== null && usable.size > 0 ? usable : null
  return models.map((model) => ({ ...model, usable: known === null || known.has(model.id) }))
}
