import { appendFile, stat } from "node:fs/promises"
import path from "node:path"
import { isRecord } from "../../shared/guards.js"
import type { LimitsHistoryAccount, LimitsSample } from "../../shared/limitsHistory.js"
import { readBoundedFile, writeAtomically } from "../core/folders.js"

export type { LimitsSample } from "../../shared/limitsHistory.js"

// Kept in the file; the page shows the last 7 days.
export const KEEP_DAYS = 8
export const SHOW_DAYS = 7
const DAY_MS = 24 * 60 * 60_000
// At most one line per account in this time, except when a window resets.
export const SAMPLE_GAP_MS = 5 * 60_000
// Two sources can round one reset time differently; a later reset by this much is a new window.
const NEW_WINDOW_MS = 2 * 60_000
const HISTORY_FILE = "limits-history.jsonl"
// About 100 bytes a line: room for two accounts over 8 days at one line per 5 minutes.
export const MAX_BYTES = 1024 * 1024
// When over the cap, the newest lines up to this much are kept.
const TRIMMED_BYTES = 768 * 1024
const MAX_LABEL_LENGTH = 200
// A prune pass every this many lines written.
const PRUNE_EVERY = 500

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value)
}

function optionalNumber(value: unknown): number | null | undefined {
  return value === null ? null : isFiniteNumber(value) ? value : undefined
}

export function parseSample(value: unknown): LimitsSample | null {
  if (!isRecord(value) || !isFiniteNumber(value.at) || typeof value.account !== "string" || value.account.length > MAX_LABEL_LENGTH) return null
  const fiveHour = optionalNumber(value.fiveHour)
  const fiveHourResetsAt = optionalNumber(value.fiveHourResetsAt)
  const sevenDay = optionalNumber(value.sevenDay)
  if (fiveHour === undefined || fiveHourResetsAt === undefined || sevenDay === undefined) return null
  return { at: value.at, account: value.account, fiveHour, fiveHourResetsAt, sevenDay }
}

// Reads the lines it can; a bad line or a broken file is skipped, never an error.
export function parseHistory(text: string | null): LimitsSample[] {
  if (text === null) return []
  const samples: LimitsSample[] = []
  for (const line of text.split("\n")) {
    if (line.trim() === "") continue
    try {
      const sample = parseSample(JSON.parse(line))
      if (sample !== null) samples.push(sample)
    } catch {
      // A torn or garbled line.
    }
  }
  return samples
}

export function sampleLine(sample: LimitsSample): string {
  return JSON.stringify({ at: sample.at, account: sample.account, fiveHour: sample.fiveHour, fiveHourResetsAt: sample.fiveHourResetsAt, sevenDay: sample.sevenDay })
}

// A later 5-hour reset than the last line's, or a lower percent, is a new window.
function windowReset(last: LimitsSample, next: LimitsSample): boolean {
  if (last.fiveHourResetsAt !== null && next.fiveHourResetsAt !== null && next.fiveHourResetsAt - last.fiveHourResetsAt >= NEW_WINDOW_MS) return true
  return last.fiveHourResetsAt !== null && next.fiveHourResetsAt !== null && Math.abs(next.fiveHourResetsAt - last.fiveHourResetsAt) < NEW_WINDOW_MS && last.fiveHour !== null && next.fiveHour !== null && next.fiveHour < last.fiveHour
}

// The lines to write for a new reading of an account.
// last: the account's last written line; before: its reading just before this one (the peak a reset ends).
export function samplesToWrite(last: LimitsSample | null, before: LimitsSample | null, next: LimitsSample): LimitsSample[] {
  if (next.fiveHour === null && next.sevenDay === null) return []
  if (last === null) return [next]
  if (windowReset(last, next)) {
    const peak = before !== null && before.at > last.at && before.fiveHourResetsAt !== null && last.fiveHourResetsAt !== null && Math.abs(before.fiveHourResetsAt - last.fiveHourResetsAt) < NEW_WINDOW_MS
    return peak ? [before, next] : [next]
  }
  return next.at - last.at >= SAMPLE_GAP_MS ? [next] : []
}

// What stays in the file: no older than 8 days, in time order, and if still over the byte cap the newest lines that fit.
export function pruneHistory(samples: readonly LimitsSample[], now: number, maxBytes = TRIMMED_BYTES): LimitsSample[] {
  const fresh = samples.filter((sample) => sample.at >= now - KEEP_DAYS * DAY_MS).sort((a, b) => a.at - b.at)
  let bytes = 0
  let from = fresh.length
  while (from > 0) {
    const size = sampleLine(fresh[from - 1]).length + 1
    if (bytes + size > maxBytes) break
    bytes += size
    from -= 1
  }
  return fresh.slice(from)
}

// The last 7 days per account, oldest first; accounts in the order they first appear.
export function historyByAccount(samples: readonly LimitsSample[], now: number): LimitsHistoryAccount[] {
  const from = now - SHOW_DAYS * DAY_MS
  const byAccount = new Map<string, LimitsSample[]>()
  for (const sample of [...samples].sort((a, b) => a.at - b.at)) {
    if (sample.at < from || sample.at > now + 60_000) continue
    byAccount.set(sample.account, [...(byAccount.get(sample.account) ?? []), sample])
  }
  return [...byAccount].map(([account, list]) => ({ account, samples: list }))
}

export interface LimitsHistory {
  // Appends lines (see samplesToWrite for which).
  record(lines: readonly LimitsSample[]): void
  // The lines written so far, pruned to the last 7 days, per account.
  read(now: number): Promise<LimitsHistoryAccount[]>
  // The last line kept per account, to start the throttle from after a restart.
  lastSamples(): Promise<LimitsSample[]>
  // Settles once every write asked for so far is done.
  flushed(): Promise<void>
}

export function openLimitsHistory(dir: string, now: () => number = Date.now): LimitsHistory {
  const file = path.join(dir, HISTORY_FILE)
  let queue: Promise<void> = Promise.resolve()
  let written = PRUNE_EVERY
  const run = (task: () => Promise<void>): void => {
    queue = queue.then(task).catch((error: unknown) => console.error(`Could not save usage history: ${error instanceof Error ? error.message : String(error)}`))
  }
  // Rewritten without old or bad lines; one pass at start and then every PRUNE_EVERY lines.
  const prune = async (): Promise<void> => {
    const text = await readBoundedFile(file, MAX_BYTES)
    if (text === null) {
      // Too big to read (or not a file): start over rather than grow without end.
      if ((await stat(file).catch(() => null)) !== null) await writeAtomically(file, "")
      return
    }
    const kept = pruneHistory(parseHistory(text), now())
    await writeAtomically(file, kept.map((sample) => `${sampleLine(sample)}\n`).join(""))
  }
  const load = async (): Promise<LimitsSample[]> => parseHistory(await readBoundedFile(file, MAX_BYTES))
  return {
    record(lines) {
      if (lines.length === 0) return
      run(async () => {
        if (written >= PRUNE_EVERY) {
          written = 0
          await prune()
        }
        await appendFile(file, lines.map((sample) => `${sampleLine(sample)}\n`).join(""), "utf8")
        written += lines.length
      })
    },
    async read(at) {
      await queue
      return historyByAccount(await load(), at)
    },
    async lastSamples() {
      await queue
      const last = new Map<string, LimitsSample>()
      for (const sample of await load()) {
        const known = last.get(sample.account)
        if (known === undefined || sample.at >= known.at) last.set(sample.account, sample)
      }
      return [...last.values()]
    },
    flushed: () => queue,
  }
}
