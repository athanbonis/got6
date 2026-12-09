import { cursorText, isScreenPage, type ScreenCursor, type ScreenPage } from "../../src/shared/screen.js"
import { apiFetch } from "./apiFetch.js"

export type ScreenRequest = { latest: true } | { after: ScreenCursor } | { before: ScreenCursor } | { message: string }

function queryOf(request: ScreenRequest): string {
  if ("after" in request) return `?after=${cursorText(request.after)}`
  if ("before" in request) return `?before=${cursorText(request.before)}`
  if ("message" in request) return `?message=${encodeURIComponent(request.message)}`
  return ""
}

// One page of an agent's screen; null when it could not be loaded.
export async function fetchScreen(paneId: string, request: ScreenRequest): Promise<ScreenPage | null> {
  try {
    const response = await apiFetch(`/api/agents/${encodeURIComponent(paneId)}/screen${queryOf(request)}`, { cache: "no-store" })
    if (!response.ok) return null
    const body: unknown = await response.json().catch(() => null)
    return isScreenPage(body) ? body : null
  } catch {
    return null
  }
}
