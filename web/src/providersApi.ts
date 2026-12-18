import { isRecord } from "../../src/shared/guards.js"
import { apiFetch } from "./apiFetch.js"
import { isProvidersList, testAnswerOf, providerPatch, type ProviderType, type ProvidersList, type TestAnswer } from "./providersView.js"

// API providers (beta): the calls the Settings, space and new-agent pages make. Errors are short codes.

export type ProviderResult = { ok: true } | { ok: false; error: string }
export type ProviderReply = { ok: true; body: unknown } | { ok: false; error: string }

async function send(method: string, url: string, payload?: object): Promise<ProviderReply> {
  try {
    const response = await apiFetch(url, { method, ...(payload === undefined ? {} : { headers: { "content-type": "application/json" }, body: JSON.stringify(payload) }) })
    const found: unknown = await response.json().catch(() => null)
    if (response.ok) return { ok: true, body: found }
    return { ok: false, error: isRecord(found) && typeof found.error === "string" ? found.error : "failed" }
  } catch {
    return { ok: false, error: "network" }
  }
}

const plain = (reply: ProviderReply): ProviderResult => (reply.ok ? { ok: true } : reply)

const change = async (url: string, payload: object): Promise<ProviderResult> => plain(await send("PUT", url, payload))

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

const entryUrl = (id: string): string => `/api/providers/${encodeURIComponent(id)}`

export type SaveResult = { ok: true; keyCleared: boolean } | { ok: false; error: string }

export async function saveProvider(id: string, fields: Parameters<typeof providerPatch>[0]): Promise<SaveResult> {
  const reply = await send("PUT", entryUrl(id), providerPatch(fields))
  return reply.ok ? { ok: true, keyCleared: isRecord(reply.body) && reply.body.keyCleared === true } : reply
}

// The key goes in the body once and is not kept anywhere in the page.
export async function createProvider(type: ProviderType, fields: Parameters<typeof providerPatch>[0], key: string): Promise<{ ok: true; id: string } | { ok: false; error: string }> {
  const reply = await send("POST", "/api/providers", { type, ...providerPatch(fields), ...(key === "" ? {} : { key }) })
  return reply.ok && isRecord(reply.body) && typeof reply.body.id === "string" ? { ok: true, id: reply.body.id } : reply.ok ? { ok: false, error: "failed" } : reply
}

export const removeProvider = async (id: string): Promise<ProviderResult> => plain(await send("DELETE", entryUrl(id)))
export const saveProviderKey = async (id: string, key: string): Promise<ProviderResult> => plain(await send("PUT", `${entryUrl(id)}/key`, { key }))
export const clearProviderKey = async (id: string): Promise<ProviderResult> => plain(await send("DELETE", `${entryUrl(id)}/key`))

export async function testProvider(id: string): Promise<{ ok: true; answer: TestAnswer } | { ok: false; error: string }> {
  const reply = await send("POST", `${entryUrl(id)}/test`)
  const answer = reply.ok ? testAnswerOf(reply.body) : null
  return answer !== null ? { ok: true, answer } : reply.ok ? { ok: false, error: "failed" } : reply
}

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
