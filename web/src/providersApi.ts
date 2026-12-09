import { isRecord } from "../../src/shared/guards.js"
import { apiFetch } from "./apiFetch.js"
import { isProvidersList, providerPatch, type ProviderConfigView, type ProvidersList } from "./providersView.js"

// API providers (beta): the calls the Settings, space and new-agent pages make. Errors are short codes.

export type ProviderResult = { ok: true } | { ok: false; error: string }

async function change(url: string, payload: object): Promise<ProviderResult> {
  try {
    const response = await apiFetch(url, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(payload) })
    if (response.ok) return { ok: true }
    const found: unknown = await response.json().catch(() => null)
    return { ok: false, error: isRecord(found) && typeof found.error === "string" ? found.error : "failed" }
  } catch {
    return { ok: false, error: "network" }
  }
}

export async function fetchProviders(): Promise<ProvidersList | null> {
  try {
    const response = await apiFetch("/api/providers", { cache: "no-store" })
    if (!response.ok) return null
    const found: unknown = await response.json()
    return isProvidersList(found) ? found : null
  } catch {
    return null
  }
}

export const saveProvider = (id: string, fields: Partial<ProviderConfigView>): Promise<ProviderResult> => change(`/api/providers/${encodeURIComponent(id)}`, providerPatch(fields))

export async function fetchSpaceProvider(spaceId: string): Promise<string | null> {
  try {
    const response = await apiFetch(`/api/spaces/${encodeURIComponent(spaceId)}/provider`, { cache: "no-store" })
    if (!response.ok) return null
    const found: unknown = await response.json()
    return isRecord(found) && typeof found.provider === "string" ? found.provider : null
  } catch {
    return null
  }
}

export const setSpaceProvider = (spaceId: string, provider: string | null): Promise<ProviderResult> => change(`/api/spaces/${encodeURIComponent(spaceId)}/provider`, { provider })
