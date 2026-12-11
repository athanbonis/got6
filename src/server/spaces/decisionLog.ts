import { chosenText, type Decision } from "../../shared/leadDesk.js"

// Pure text for a space's decisions file (DECISIONS.md): one line per decision, appended by Got6, editable by the owner.
// Line: "- 2026-12-01 14:05 · <question> → <answer> · <reason> · <who> · <link>". Agent-neutral.

export const DECISIONS_FILE = "DECISIONS.md"
export const DECISIONS_HEADER = "# Decisions\n\nGot6 adds a line for each decision made in this space. You may edit this file by hand.\n\n"

export const MAX_LINE = 400
export const MAX_QUESTION = 100
export const MAX_ANSWER = 100
export const MAX_REASON = 100
export const MAX_WHO = 20
export const MAX_LINK = 40
// For an agent's first prompt.
export const RECENT_ENTRIES = 20
export const MAX_RECENT_TEXT = 4 * 1024
// For the fresh session's first message on a handover.
export const MAX_HANDOVER_TEXT = 8 * 1024

export interface DecisionEntry {
  at: Date
  question: string
  answer: string
  reason: string
  who: string
  link: string
}

// One line, no separators of its own, cut to max.
export function cleanField(text: string, max: number): string {
  const flat = text.replace(/[\r\n\t]+/g, " ").replace(/ {2,}/g, " ").trim()
  if (flat.length <= max) return flat
  return `${flat.slice(0, max - 1).trimEnd()}…`
}

const pad = (value: number): string => String(value).padStart(2, "0")

// Local time, to the minute.
export function decisionTime(at: Date): string {
  return `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())} ${pad(at.getHours())}:${pad(at.getMinutes())}`
}

export function decisionLine(entry: DecisionEntry): string {
  const field = (text: string, max: number): string => cleanField(text, max) || "-"
  const line = `- ${decisionTime(entry.at)} · ${field(entry.question, MAX_QUESTION)} → ${field(entry.answer, MAX_ANSWER)} · ${field(entry.reason, MAX_REASON)} · ${field(entry.who, MAX_WHO)} · ${field(entry.link, MAX_LINK)}`
  return line.length <= MAX_LINE ? line : `${line.slice(0, MAX_LINE - 1)}…`
}

// An answered card about a space, as the owner's decision; null when it names no space or has no answer.
// The reason is the lead's (or annotating lead's) why, only when the owner took that pick.
export function cardEntry(decision: Pick<Decision, "id" | "title" | "options" | "answer" | "pick" | "why" | "leadWhy" | "raisedBy" | "about">): { workspaceId: string; entry: Omit<DecisionEntry, "at"> } | null {
  const workspaceId = decision.about.workspaceId
  if (workspaceId === null || decision.answer === null) return null
  const tookPick = decision.answer.option !== null && decision.answer.option === decision.pick
  const why = decision.raisedBy === undefined ? decision.why : (decision.leadWhy ?? "")
  return { workspaceId, entry: { question: decision.title, answer: chosenText(decision), reason: tookPick ? why : "", who: "owner", link: `card ${decision.id}` } }
}

type Parsed ={ line: string; at: number | null }

const DATED = /^- (\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2})\b/

// Every "- " line is an entry, hand-written ones too; at is null when it has no date Got6 can read.
export function parseEntries(text: string): Parsed[] {
  return text
    .split(/\r?\n/)
    .map((line) => line.trimEnd())
    .filter((line) => line.startsWith("- "))
    .map((line) => {
      const match = DATED.exec(line)
      if (!match) return { line, at: null }
      const [, year, month, day, hour, minute] = match.map(Number)
      return { line, at: new Date(year, month - 1, day, hour, minute).getTime() }
    })
}

// The newest lines that fit in max, oldest first; how many were left out.
function newestThatFit(lines: readonly string[], max: number): { kept: string[]; left: number } {
  const kept: string[] = []
  let size = 0
  for (let index = lines.length - 1; index >= 0; index--) {
    const line = lines[index]
    if (size + line.length + 1 > max) break
    kept.unshift(line)
    size += line.length + 1
  }
  return { kept, left: lines.length - kept.length }
}

// Entries are to the minute, so the minute a session started counts as in it.
const minuteOf = (since: number): number => since - (since % 60_000)

// For an agent's first prompt: the last entries, about 4 KB; null when there are none. With before (a handover's old
// session start), only entries from before it: the handover's first message carries the later ones.
export function recentDecisionsText(text: string, file: string, before: number | null = null): string | null {
  const from = before === null ? null : minuteOf(before)
  const lines = parseEntries(text)
    .filter((entry) => from === null || entry.at === null || entry.at < from)
    .map((entry) => entry.line)
  if (lines.length === 0) return null
  const { kept } = newestThatFit(lines.slice(-RECENT_ENTRIES), MAX_RECENT_TEXT)
  if (kept.length === 0) return null
  return [from === null ? `Decisions made in this space (newest last):` : `Earlier decisions in this space (newest last):`, ...kept, `The full list is in ${file}.`].join("\n")
}

// For a fresh session after a handover: entries since the old session started, about 8 KB; null when none.
export function handoverDecisionsText(text: string, file: string, since: number | null): string | null {
  const from = since === null ? null : minuteOf(since)
  const lines = parseEntries(text)
    .filter((entry) => from === null || (entry.at !== null && entry.at >= from))
    .map((entry) => entry.line)
  if (lines.length === 0) return null
  const { kept, left } = newestThatFit(lines, MAX_HANDOVER_TEXT)
  const older = left > 0 || since !== null ? `Older ones are in ${file}.` : `The full list is in ${file}.`
  return [`Decisions made in this space during your earlier session:`, ...kept, older].join("\n")
}

export interface ParsedDecision {
  // "2026-12-01 14:05" as written; null when the line has no date Got6 can read.
  at: string | null
  question: string
  answer: string
  reason: string
  who: string
  link: string
  // The optional 6th part: "outcome:approved pr:acme/x#2 commit:9e1b4c2 msg:id".
  tokens: Record<string, string>
  // Parts missing or extra, no arrow or no date: it still shows what it has.
  malformed: boolean
}

const TOKEN = /^([a-z][a-z0-9_-]*):(\S+)$/i
const DATE_PREFIX = /^- (\d{4}-\d{2}-\d{2} \d{2}:\d{2})\b/

const dashEmpty = (text: string | undefined): string => (text === undefined || text.trim() === "-" ? "" : text.trim())

// Reads a "- " line for the log view. Never throws; old lines are read as they are and never rewritten.
export function parseDecisionLine(line: string): ParsedDecision {
  const dated = DATE_PREFIX.exec(line)
  const rest = dated ? line.slice(dated[0].length).replace(/^ · /, "") : line.replace(/^- /, "")
  const parts = rest.split(" · ")
  const tokens: Record<string, string> = {}
  let tokensOk = true
  if (parts.length >= 5) {
    const words = parts[4].trim().split(/\s+/).filter((word) => word !== "")
    tokensOk = words.length > 0
    for (const word of words) {
      const match = TOKEN.exec(word)
      if (match) tokens[match[1].toLowerCase()] = match[2]
      else tokensOk = false
    }
    if (!tokensOk) for (const key of Object.keys(tokens)) delete tokens[key]
  }
  const arrow = parts[0].indexOf(" → ")
  const question = arrow === -1 ? parts[0] : parts[0].slice(0, arrow)
  const answer = arrow === -1 ? "" : parts[0].slice(arrow + 3)
  const malformed = dated === null || arrow === -1 || parts.length < 4 || parts.length > 5 || !tokensOk
  return { at: dated ? dated[1] : null, question: dashEmpty(question), answer: dashEmpty(answer), reason: dashEmpty(parts[1]), who: dashEmpty(parts[2]), link: dashEmpty(parts[3]), tokens, malformed }
}
