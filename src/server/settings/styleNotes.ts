import { mkdir } from "node:fs/promises"
import path from "node:path"
import { addNoteLine, checkNotesText, type NotesResult } from "../../shared/styleNotes.js"
import { readOptional, writeAtomically } from "../core/folders.js"

// The lead's style notes: style-notes.txt in the data folder. Never sent anywhere except into the lead's own prompt.
export interface StyleNotes {
  read(): Promise<string>
  // The owner's edit; checked here too.
  set(raw: unknown): Promise<NotesResult>
  // The lead's one line.
  add(raw: unknown): Promise<NotesResult>
  reset(): Promise<void>
}

const FILE = "style-notes.txt"

export function createStyleNotes(io: { load: () => Promise<string>; persist: (text: string) => Promise<void> }): StyleNotes {
  let queue: Promise<unknown> = Promise.resolve()
  const serial = <T>(run: () => Promise<T>): Promise<T> => {
    const job = queue.then(run)
    queue = job.catch(() => undefined)
    return job
  }
  return {
    read: () => serial(io.load),
    set: (raw) =>
      serial(async () => {
        const checked = checkNotesText(raw)
        if (checked.ok) await io.persist(checked.text)
        return checked
      }),
    add: (raw) =>
      serial(async () => {
        const added = addNoteLine(await io.load(), raw)
        if (added.ok) await io.persist(added.text)
        return added
      }),
    reset: () => serial(() => io.persist("")),
  }
}

export async function openStyleNotes(dir: string): Promise<StyleNotes> {
  await mkdir(dir, { recursive: true })
  const file = path.join(dir, FILE)
  return createStyleNotes({ load: async () => (await readOptional(file)) ?? "", persist: (text) => writeAtomically(file, text) })
}

export const NOTES_PER_HOUR = 10

// In memory: a restart starts the count again.
export function createNoteLimiter(now: () => number = Date.now): { take: () => boolean } {
  let made: number[] = []
  return {
    take: () => {
      const since = now() - 3_600_000
      made = made.filter((at) => at > since)
      if (made.length >= NOTES_PER_HOUR) return false
      made.push(now())
      return true
    },
  }
}

// note_style: the lead adds one line. Every try counts, so a refusal for size is limited too.
export async function noteStyle(notes: StyleNotes, limiter: { take: () => boolean }, input: unknown): Promise<{ ok: true; text: string } | { ok: false; error: string }> {
  if (!limiter.take()) return { ok: false, error: `Limit reached: ${NOTES_PER_HOUR} style notes an hour. Don't retry.` }
  const raw = typeof input === "object" && input !== null && "note" in input ? input.note : undefined
  const added = await notes.add(raw)
  return added.ok ? { ok: true, text: "Saved. It shapes style only, from the next session." } : added
}
