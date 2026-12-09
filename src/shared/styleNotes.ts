// The lead's style notes: short lines about how the owner likes replies. Style only, never facts.
export const MAX_NOTE_LENGTH = 160
export const MAX_NOTE_LINES = 40
export const MAX_NOTES_BYTES = 4096

export type NotesResult = { ok: true; text: string } | { ok: false; error: string }

const oneLine = (raw: string): string => raw.replace(/\s+/g, " ").trim()

export function noteLines(text: string): string[] {
  return text.split(/\r?\n/).map(oneLine).filter((line) => line !== "")
}

const joined = (lines: readonly string[]): string => (lines.length === 0 ? "" : `${lines.join("\n")}\n`)

const byteLength = (text: string): number => new TextEncoder().encode(text).length

// The owner's edit: each line trimmed, blanks dropped, then the caps. Refuses rather than cutting.
export function checkNotesText(raw: unknown): NotesResult {
  if (typeof raw !== "string") return { ok: false, error: "Send the notes as text." }
  const lines = noteLines(raw)
  if (lines.some((line) => line.length > MAX_NOTE_LENGTH)) return { ok: false, error: `Each note is at most ${MAX_NOTE_LENGTH} characters.` }
  if (lines.length > MAX_NOTE_LINES) return { ok: false, error: `At most ${MAX_NOTE_LINES} notes.` }
  const text = joined(lines)
  if (byteLength(text) > MAX_NOTES_BYTES) return { ok: false, error: `The notes are over ${MAX_NOTES_BYTES / 1024} KB.` }
  return { ok: true, text }
}

// The lead adds one line. Full means refused: nothing is dropped behind the owner's back.
export function addNoteLine(current: string, raw: unknown): NotesResult {
  if (typeof raw !== "string") return { ok: false, error: "note: one short line of text." }
  const line = oneLine(raw)
  if (line === "") return { ok: false, error: "note: one short line of text." }
  if (line.length > MAX_NOTE_LENGTH) return { ok: false, error: `note: at most ${MAX_NOTE_LENGTH} characters. Shorten it.` }
  const lines = noteLines(current)
  if (lines.some((one) => one.toLowerCase() === line.toLowerCase())) return { ok: false, error: "That note is already saved." }
  if (lines.length >= MAX_NOTE_LINES) return { ok: false, error: `The style notes are full (${MAX_NOTE_LINES}). Don't retry; the owner can trim them in Settings > Lead.` }
  const text = joined([...lines, line])
  if (byteLength(text) > MAX_NOTES_BYTES) return { ok: false, error: "The style notes are full. Don't retry; the owner can trim them in Settings > Lead." }
  return { ok: true, text }
}

// The paragraph for the lead's role text; "" when there are no notes.
export function styleNotesParagraph(notes: string): string {
  const lines = noteLines(notes)
  if (lines.length === 0) return ""
  return `How the owner likes it:\n${lines.map((line) => `- ${line}`).join("\n")}\nStyle only; every fact, rule, limit and card above stays the same.`
}
