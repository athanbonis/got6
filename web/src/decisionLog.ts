import { NO_REASON_TEXT, searchRows, type LogRow, type LogOutcome } from "../../src/shared/decisionLogView.js"

// Lead desk, Decisions tab: plain helpers for the log page.

export const OUTCOME_LABEL: Readonly<Record<LogOutcome, string>> = { approved: "approved", declined: "declined", changed: "changed", chat: "chat", answered: "answered" }

export const UNKNOWN_DAY = "Unknown date"
const MAX_ASK_ROWS = 5

export const reasonText = (row: LogRow): string => (row.reason === "" ? NO_REASON_TEXT : row.reason)

// Newest day first; rows keep the order they came in. Rows with no readable date go last.
export function groupByDay(rows: readonly LogRow[]): Array<{ day: string; rows: LogRow[] }> {
  const days = new Map<string, LogRow[]>()
  for (const row of rows) {
    const day = row.at === null ? UNKNOWN_DAY : row.at.slice(0, 10)
    days.set(day, [...(days.get(day) ?? []), row])
  }
  return [...days.entries()]
    .sort(([a], [b]) => (a === UNKNOWN_DAY ? 1 : b === UNKNOWN_DAY ? -1 : a < b ? 1 : a > b ? -1 : 0))
    .map(([day, group]) => ({ day, rows: group }))
}

export interface SpaceOption {
  id: string
  label: string
  archived: boolean
  count: number
}

export function spaceOptions(rows: readonly LogRow[]): SpaceOption[] {
  const byId = new Map<string, SpaceOption>()
  for (const row of rows) {
    const found = byId.get(row.spaceId)
    if (found) found.count++
    else byId.set(row.spaceId, { id: row.spaceId, label: row.space, archived: row.archived, count: 1 })
  }
  return [...byId.values()].sort((a, b) => a.label.localeCompare(b.label))
}

export function whoOptions(rows: readonly LogRow[]): string[] {
  return [...new Set(rows.map((row) => row.who).filter((who) => who !== ""))].sort()
}

export interface AskAnswer {
  lead: string
  rows: LogRow[]
  total: number
}

// Keyword search only (no model): the best few matches and how many there are.
export function askAnswer(rows: readonly LogRow[], question: string): AskAnswer {
  if (question.trim() === "") return { lead: "Type a few words to look for.", rows: [], total: 0 }
  const found = searchRows(rows, question)
  if (found.length === 0) return { lead: "No decision matches those words.", rows: [], total: 0 }
  const shown = found.slice(0, MAX_ASK_ROWS)
  const noun = found.length === 1 ? "decision matches" : "decisions match"
  return { lead: found.length > shown.length ? `${found.length} ${noun}. The ${shown.length} best:` : `${found.length} ${noun}:`, rows: shown, total: found.length }
}

export function exportName(format: "md" | "csv", day: Date): string {
  const pad = (value: number): string => String(value).padStart(2, "0")
  return `got6-decisions-${day.getFullYear()}-${pad(day.getMonth() + 1)}-${pad(day.getDate())}.${format}`
}
