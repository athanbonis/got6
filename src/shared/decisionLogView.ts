import { fold, matchesAll, queryWords } from "./searchText.js"

// The decision log: every space's decisions file as rows. Read-only. Pure helpers for the server and the page.

export type LogOutcome = "approved" | "declined" | "changed" | "chat" | "answered"
export const LOG_OUTCOMES: readonly LogOutcome[] = ["approved", "declined", "changed", "chat", "answered"]

export function isLogOutcome(value: unknown): value is LogOutcome {
  return typeof value === "string" && (LOG_OUTCOMES as readonly string[]).includes(value)
}

export const NO_REASON_TEXT = "no reason given"

export interface LogSpace {
  id: string
  label: string
  // Its space is gone from Got6; the file is still read.
  archived: boolean
}

export interface LogRow {
  id: string
  spaceId: string
  space: string
  archived: boolean
  // "2026-12-01 14:05" as written; null when the line has no readable date.
  at: string | null
  question: string
  answer: string
  // "" when none; shown as NO_REASON_TEXT.
  reason: string
  who: string
  link: string
  outcome: LogOutcome
  pr: string
  commit: string
  msg: string
  // The line as it is in the file.
  raw: string
  // The line is not as Got6 wrote it.
  edited: boolean
  malformed: boolean
}

export interface LogWarning {
  space: string
  kind: "unreadable" | "edited"
  text: string
}

export interface LogView {
  rows: LogRow[]
  warnings: LogWarning[]
}

export interface LogFilter {
  space: string | null
  outcome: LogOutcome | null
  who: string | null
  // "YYYY-MM-DD", both ends included.
  from: string | null
  to: string | null
  q: string
}

export const NO_FILTER: LogFilter = { space: null, outcome: null, who: null, from: null, to: null, q: "" }

const later = (a: LogRow, b: LogRow): number => (a.at ?? "") < (b.at ?? "") ? 1 : (a.at ?? "") > (b.at ?? "") ? -1 : 0

// Keyword search, no model: every word must be somewhere in the row. Question hits rank above answer hits above the rest; newest first among equals.
export function searchRows(rows: readonly LogRow[], query: string): LogRow[] {
  const words = queryWords(query)
  if (words.length === 0) return [...rows]
  const scored: Array<{ row: LogRow; score: number }> = []
  for (const row of rows) {
    const fields: Array<[string, number]> = [[fold(row.question), 3], [fold(row.answer), 2], [fold(`${row.reason} ${row.who} ${row.space}`), 1]]
    if (!matchesAll(fields.map(([text]) => text).join(" "), words)) continue
    let score = 0
    for (const word of words) score += Math.max(0, ...fields.filter(([text]) => text.includes(word)).map(([, weight]) => weight))
    scored.push({ row, score })
  }
  return scored.sort((a, b) => b.score - a.score || later(a.row, b.row)).map(({ row }) => row)
}

export function filterRows(rows: readonly LogRow[], filter: LogFilter): LogRow[] {
  const kept = rows.filter((row) => {
    if (filter.space !== null && row.spaceId !== filter.space) return false
    if (filter.outcome !== null && row.outcome !== filter.outcome) return false
    if (filter.who !== null && row.who !== filter.who) return false
    if (filter.from !== null || filter.to !== null) {
      if (row.at === null) return false
      const day = row.at.slice(0, 10)
      if (filter.from !== null && day < filter.from) return false
      if (filter.to !== null && day > filter.to) return false
    }
    return true
  })
  return filter.q.trim() === "" ? [...kept].sort(later) : searchRows(kept, filter.q)
}

const cellOf = (text: string): string => text.replace(/\|/g, "\\|").replace(/\s+/g, " ")

// Cells that start with tab or CR, or whose first non-space character is = + - @, get a leading quote so spreadsheets do not run them.
function csvCell(text: string): string {
  const safe = /^(?:[\t\r]|\s*[=+\-@])/.test(text) ? `'${text}` : text
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe
}

// Markdown or CSV. A warning for each file that could not be read comes first, so the rest still exports.
export function exportText(rows: readonly LogRow[], warnings: readonly LogWarning[], format: "md" | "csv"): string {
  if (format === "csv") {
    const head = "date,space,question,answer,why,who,outcome,card,pr,commit,archived,edited"
    const lines = rows.map((row) => [row.at ?? "", row.space, row.question, row.answer, row.reason, row.who, row.outcome, row.link, row.pr, row.commit, row.archived ? "yes" : "no", row.edited ? "yes" : "no"].map(csvCell).join(","))
    return [...warnings.map((warning) => `# Warning: ${warning.text}`), head, ...lines].join("\n") + "\n"
  }
  const table = rows.map((row) => {
    const notes = [row.edited ? "edited" : "", row.pr === "" ? "" : `pr ${row.pr}`, row.commit === "" ? "" : `commit ${row.commit}`].filter((note) => note !== "").join(", ")
    const cells = [row.at ?? "unknown", row.archived ? `${row.space} (archived)` : row.space, row.question, row.answer, row.reason === "" ? NO_REASON_TEXT : row.reason, row.who, row.outcome, notes]
    return `| ${cells.map(cellOf).join(" | ")} |`
  })
  return [...warnings.map((warning) => `> Warning: ${warning.text}`), ...(warnings.length > 0 ? [""] : []), "# Decisions", "", `${rows.length} ${rows.length === 1 ? "decision" : "decisions"}.`, "", "| When | Space | Question | Answer | Why | Who | Outcome | Notes |", "| --- | --- | --- | --- | --- | --- | --- | --- |", ...table].join("\n") + "\n"
}

const SENSITIVE: ReadonlyArray<readonly [string, RegExp]> = [
  ["key or token", /\b(?:sk|pk|ghp|gho|xox[baprs]|AKIA)[-_A-Za-z0-9]{16,}|(?:api[_ -]?key|token|secret)\s*[:=]\s*\S{8,}/i],
  ["email address", /[^\s@]+@[^\s@]+\.[a-z]{2,}/i],
  ["password", /password\s*[:=]\s*\S+/i],
  ["private key", /BEGIN [A-Z ]*PRIVATE KEY/],
]

// Kinds of text in the rows that look sensitive, for the confirm step before an export.
export function sensitiveKinds(rows: readonly LogRow[]): string[] {
  const text = rows.map((row) => `${row.question}\n${row.answer}\n${row.reason}`).join("\n")
  return SENSITIVE.filter(([, pattern]) => pattern.test(text)).map(([kind]) => kind)
}
