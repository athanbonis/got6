import type { Message } from "../../src/shared/types.js"

export const GROUP_GAP_MS = 5 * 60_000

export type ChatRow =
  | { kind: "day"; day: string }
  | { kind: "new" }
  | { kind: "worked"; message: Message; ms: number }
  | { kind: "message"; message: Message; first: boolean }

export interface ChatRowOptions {
  // The local calendar day of a timestamp as "YYYY-MM-DD".
  dayOf: (at: string) => string
  newId: string | null
  // Prompts shown through another message, such as the rest of a standup; they get no row.
  hidden?: ReadonlySet<string>
  // Messages the chat folds into a line of their own (a handover's notebook reply); still stored.
  folded?: ReadonlySet<string>
  // The Lead chat skips "blocked" notices: the owner already sees the card or ask that blocks it.
  skipBlocked?: boolean
  // The Lead chat has no "worked for" lines.
  noWorked?: boolean
}

function author(message: Message): string {
  if (message.kind === "prompt") return message.lead === undefined ? "me" : `lead:${message.lead}`
  return `pane:${message.paneId}`
}

export function chatRows(messages: Message[], { dayOf, newId, hidden, folded, skipBlocked, noWorked }: ChatRowOptions): ChatRow[] {
  const rows: ChatRow[] = []
  let previous: Message | null = null
  let previousDay: string | null = null
  // Prompts per pane still waiting for their first reply; messages come in time order.
  const unanswered = new Map<string, string>()
  for (const message of messages) {
    if (folded?.has(message.id)) continue
    if (message.kind === "prompt" && hidden?.has(message.id)) {
      unanswered.set(message.paneId, message.at)
      continue
    }
    if (skipBlocked === true && message.kind === "blocked") continue
    const day = dayOf(message.at)
    let breaks = previous === null || previous.kind === "blocked" || message.kind === "blocked"
    if (day !== previousDay) {
      rows.push({ kind: "day", day })
      breaks = true
    }
    if (message.id === newId) {
      rows.push({ kind: "new" })
      breaks = true
    }
    if (message.kind === "prompt") unanswered.set(message.paneId, message.at)
    const promptAt = message.kind === "reply" ? unanswered.get(message.paneId) : undefined
    if (promptAt !== undefined) {
      unanswered.delete(message.paneId)
      if (noWorked !== true) rows.push({ kind: "worked", message, ms: Date.parse(message.at) - Date.parse(promptAt) })
      breaks = true
    }
    if (previous !== null && (author(previous) !== author(message) || Date.parse(message.at) - Date.parse(previous.at) > GROUP_GAP_MS)) {
      breaks = true
    }
    rows.push({ kind: "message", message, first: breaks })
    previous = message
    previousDay = day
  }
  return rows
}

function pad(value: number): string {
  return String(value).padStart(2, "0")
}

export function localDay(at: string): string {
  const date = new Date(at)
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]
const DAY_MS = 86_400_000

function dayStart(day: string): Date {
  const [year, month, date] = day.split("-").map(Number)
  return new Date(Date.UTC(year, month - 1, date))
}

export function dayLabel(day: string, today: string): string {
  const start = dayStart(day)
  const diff = Math.round((dayStart(today).getTime() - start.getTime()) / DAY_MS)
  if (diff === 0) return "Today"
  if (diff === 1) return "Yesterday"
  const label = `${WEEKDAYS[start.getUTCDay()]} ${start.getUTCDate()} ${MONTHS[start.getUTCMonth()]}`
  return day.slice(0, 4) === today.slice(0, 4) ? label : `${label} ${start.getUTCFullYear()}`
}

// Unread counts agent messages only, so the divider sits above the first unread one of those.
export function newDividerId(messages: Message[], lastSeen: string | null): string | null {
  const first = messages.find((message) => message.kind !== "prompt" && (lastSeen === null || message.at > lastSeen))
  return first?.id ?? null
}
