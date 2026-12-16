import { randomBytes } from "node:crypto"
import path from "node:path"
import { readOptional } from "../core/folders.js"

// The lead's own notes, people/<id>/memory.md in the data folder. The id is the lead's saved id in lead-desk.json.
// Got6 only reads this file; the lead writes it itself. A missing, empty or odd file means no notes.

// The newest part goes into the first message, so a long file cannot fill the context.
export const MAX_PROMPT_MEMORY = 12_000

export function memoryForPrompt(memory: string): string {
  const text = memory.trim()
  if (text.length <= MAX_PROMPT_MEMORY) return text
  return `[older notes left out]\n${text.slice(text.length - MAX_PROMPT_MEMORY)}`
}

const ID = /^[A-Za-z0-9_-]{1,64}$/

export function newLeadId(): string {
  return randomBytes(6).toString("hex")
}

// The lead's notes folder; null when the saved id is not a plain name.
export function leadNotesFolder(dir: string, id: string): string | null {
  return ID.test(id) ? path.join(dir, "people", id) : null
}

export async function readLeadMemory(dir: string, id: string | null): Promise<string> {
  const folder = id === null ? null : leadNotesFolder(dir, id)
  if (folder === null) return ""
  return (await readOptional(path.join(folder, "memory.md"))) ?? ""
}
