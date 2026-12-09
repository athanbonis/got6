import { useSyncExternalStore } from "react"
import { isCustomThemeId, type CustomTheme } from "../../src/shared/customThemes.js"
import { isRecord } from "../../src/shared/guards.js"
import { validateTokens } from "../../src/shared/themes.js"
import { apiFetch } from "./apiFetch.js"

// The owner's own themes, kept in memory for the page. The server holds the truth; every change comes back through it.

export interface CustomState {
  themes: readonly CustomTheme[]
  loaded: boolean
}

let state: CustomState = { themes: [], loaded: false }
const listeners = new Set<() => void>()

function set(next: CustomState): void {
  state = next
  for (const listener of listeners) listener()
}

export function subscribeCustom(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function customState(): CustomState {
  return state
}

export function customThemeById(id: string): CustomTheme | null {
  return state.themes.find((theme) => theme.id === id) ?? null
}

export function useCustomThemes(): CustomState {
  return useSyncExternalStore(subscribeCustom, customState)
}

function toTheme(value: unknown): CustomTheme | null {
  if (!isRecord(value) || !isCustomThemeId(value.id) || typeof value.name !== "string" || typeof value.draft !== "boolean" || typeof value.createdAt !== "string") return null
  const tokens = validateTokens(value.tokens)
  return tokens === null ? null : { id: value.id, name: value.name, tokens, draft: value.draft, createdAt: value.createdAt }
}

export async function loadCustomThemes(): Promise<void> {
  try {
    const response = await apiFetch("/api/themes", { cache: "no-store" })
    const body: unknown = response.ok ? await response.json() : null
    if (!isRecord(body) || !Array.isArray(body.themes)) return
    set({ themes: body.themes.map(toTheme).filter((theme): theme is CustomTheme => theme !== null), loaded: true })
  } catch {
    // Offline: the list stays as it was.
  }
}

export type ThemeSave = { ok: true; theme: CustomTheme } | { ok: false; message: string }

async function send(method: string, url: string, body?: unknown): Promise<ThemeSave | { ok: true; theme: null }> {
  try {
    const response = await apiFetch(url, { method, ...(body === undefined ? {} : { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }) })
    const reply: unknown = await response.json().catch(() => null)
    if (!response.ok) return { ok: false, message: isRecord(reply) && typeof reply.error === "string" ? reply.error : "Could not do that." }
    await loadCustomThemes()
    return { ok: true, theme: isRecord(reply) ? toTheme(reply.theme) : null }
  } catch {
    return { ok: false, message: "Could not reach Got6." }
  }
}

function withTheme(done: ThemeSave | { ok: true; theme: null }): ThemeSave {
  if (!done.ok) return done
  return done.theme === null ? { ok: false, message: "Got6 sent an unexpected answer." } : { ok: true, theme: done.theme }
}

export const saveNewTheme = async (input: { name: string; tokens: CustomTheme["tokens"] }): Promise<ThemeSave> => withTheme(await send("POST", "/api/themes", input))
export const updateTheme = async (id: string, input: { name?: string; tokens?: CustomTheme["tokens"] }): Promise<ThemeSave> => withTheme(await send("PUT", `/api/themes/${id}`, input))
export const keepTheme = async (id: string): Promise<ThemeSave> => withTheme(await send("POST", `/api/themes/${id}/keep`))
export async function deleteTheme(id: string): Promise<{ ok: true } | { ok: false; message: string }> {
  const done = await send("DELETE", `/api/themes/${id}`)
  return done.ok ? { ok: true } : { ok: false, message: done.message }
}
