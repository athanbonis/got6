import { isRecord } from "../../src/shared/guards.js"
import { apiFetch } from "./apiFetch.js"

export type NotesSave = { ok: true; text: string } | { ok: false; error: string }

async function textOf(response: Response): Promise<NotesSave> {
  const body: unknown = await response.json().catch(() => null)
  if (response.ok && isRecord(body) && typeof body.text === "string") return { ok: true, text: body.text }
  return { ok: false, error: isRecord(body) && typeof body.error === "string" ? body.error : "Could not save. Try again." }
}

// null when it could not be loaded.
export async function fetchStyleNotes(): Promise<string | null> {
  try {
    const done = await textOf(await apiFetch("/api/style-notes", { cache: "no-store" }))
    return done.ok ? done.text : null
  } catch {
    return null
  }
}

export async function saveStyleNotes(text: string): Promise<NotesSave> {
  try {
    return await textOf(await apiFetch("/api/style-notes", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ text }) }))
  } catch {
    return { ok: false, error: "Could not save. Try again." }
  }
}

export async function resetStyleNotes(): Promise<NotesSave> {
  try {
    return await textOf(await apiFetch("/api/style-notes", { method: "DELETE" }))
  } catch {
    return { ok: false, error: "Could not reset. Try again." }
  }
}
