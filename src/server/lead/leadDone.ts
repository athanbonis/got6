import { appendFile, chmod, mkdir } from "node:fs/promises"
import path from "node:path"
import { DONE_KEEP_LINES, DONE_SHOWN, doneSummary, keptDone, parseDoneLine, recentDone, type DoneEntry, type NewDoneEntry } from "../../shared/leadDone.js"
import { redactSecrets } from "../messages/activityLog.js"
import { readOptional, writeAtomically } from "../core/folders.js"

// Lead desk: the Done feed, lead-done.jsonl in the data folder. Append-only while running, trimmed when Got6 starts.
// Summaries are one line, capped and redacted. Agent-neutral.

export const DONE_FILE = "lead-done.jsonl"

export interface LeadDone {
  // Saved before it resolves; never throws.
  record(entry: NewDoneEntry): Promise<void>
  // The newest first.
  recent(count?: number): DoneEntry[]
}

export interface LeadDoneDeps {
  append: (line: string) => Promise<void>
  initial?: readonly DoneEntry[]
  // Got6's own secrets, taken out of summaries (common key shapes always are).
  secrets?: () => readonly string[]
  now?: () => number
}

export function createLeadDone(deps: LeadDoneDeps): LeadDone {
  const now = deps.now ?? Date.now
  let entries = [...(deps.initial ?? [])]
  let queue: Promise<unknown> = Promise.resolve()
  return {
    record: (input) => {
      const entry: DoneEntry = { ...input, at: new Date(now()).toISOString(), summary: doneSummary(redactSecrets(input.summary, deps.secrets?.() ?? [])) }
      // In order, one at a time; kept in memory once on disk.
      const write = async (): Promise<void> => {
        await deps.append(`${JSON.stringify(entry)}\n`)
        entries = [...entries, entry].slice(-DONE_KEEP_LINES)
      }
      const next = queue.then(write)
      queue = next.catch(() => undefined)
      return next.catch(() => undefined)
    },
    recent: (count = DONE_SHOWN) => recentDone(entries, count),
  }
}

// Reads the file, trims it to the keep window and opens it for appends (0600 where the OS supports it).
export async function openLeadDone(dir: string, secrets: () => readonly string[], now: () => number = Date.now): Promise<LeadDone> {
  await mkdir(dir, { recursive: true })
  const file = path.join(dir, DONE_FILE)
  const lines = ((await readOptional(file)) ?? "").split("\n").filter((line) => line.trim() !== "")
  const parsed = lines.flatMap((line) => parseDoneLine(line) ?? [])
  const kept = keptDone(parsed, now())
  if (kept.length !== lines.length) {
    await writeAtomically(file, kept.map((entry) => `${JSON.stringify(entry)}\n`).join(""))
    await chmod(file, 0o600).catch(() => undefined)
  }
  return createLeadDone({ append: (line) => appendFile(file, line, { encoding: "utf8", mode: 0o600 }), initial: kept, secrets, now })
}
