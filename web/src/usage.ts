import type { AgentUsage, LimitWindowName, UsageAlert, UsageLimits } from "../../src/shared/types.js"
import { durationWords, formatTime } from "./format.js"

const AMBER_FROM = 70
const RED_FROM = 90
const STALE_AFTER_MS = 10 * 60_000
const MINUTE_MS = 60_000
const HOUR_MINUTES = 60
const DAY_HOURS = 24

export type ContextLevel = "quiet" | "amber" | "red"

export function contextLevel(percent: number): ContextLevel {
  if (percent >= RED_FROM) return "red"
  return percent >= AMBER_FROM ? "amber" : "quiet"
}

export function contextLabel(percent: number): string {
  return `Context ${Math.round(percent)}%`
}

// "552k", "1M", "1.2M".
export function tokenWords(tokens: number): string {
  if (tokens >= 1_000_000) return `${Number((tokens / 1_000_000).toFixed(1))}M`
  if (tokens >= 1000) return `${Math.round(tokens / 1000)}k`
  return String(Math.round(tokens))
}

// What the context hover names as the limit: none (the lead), the 85% handover, or where the agent compacts.
export type ContextLimit = "none" | "handover" | "compact"

// Same mark as the server's auto handover rule.
export const HANDOVER_AT_PERCENT = 85

// The lead gets no context hover; other agents hand over at 85% where their space's switch is on.
export function contextLimitFor(agent: { deskLead?: boolean }, handoverOn: boolean): ContextLimit {
  if (agent.deskLead === true) return "none"
  return handoverOn ? "handover" : "compact"
}

// The hover text for a context bar: "55% of context · compacts at ~97% · as of 14:05", or "· hands over at 85% ·".
// null with nothing to show, and always for the lead.
export function contextTip(usage: AgentUsage, now: number = Date.now(), limit: ContextLimit = "compact"): string | null {
  const { contextPercent: percent, contextCompactAt: compactAt, at } = usage
  if (percent === null || limit === "none") return null
  const parts = [`${Math.round(percent)}% of context`]
  if (limit === "handover") parts.push(`hands over at ${HANDOVER_AT_PERCENT}%`)
  else if (compactAt !== null) parts.push(`compacts at ~${Math.round(compactAt)}%`)
  parts.push(`as of ${formatTime(new Date(at).toISOString(), new Date(now))}`)
  return parts.join(" · ")
}

function pair(big: number, bigUnit: string, small: number, smallUnit: string): string {
  return small === 0 ? `${big} ${bigUnit}` : `${big} ${bigUnit} ${small} ${smallUnit}`
}

// Time until a reset, short: "45 min", "2 h 10 min", "3 d".
export function timeLeftWords(resetsAt: number, now: number): string {
  const minutes = Math.floor((resetsAt - now) / MINUTE_MS)
  if (minutes < 1) return "under 1 min"
  if (minutes < HOUR_MINUTES) return `${minutes} min`
  const hours = Math.floor(minutes / HOUR_MINUTES)
  if (hours < DAY_HOURS) return pair(hours, "h", minutes % HOUR_MINUTES, "min")
  return pair(Math.floor(hours / DAY_HOURS), "d", hours % DAY_HOURS, "h")
}

export function resetsInWords(resetsAt: number, now: number): string {
  if (resetsAt <= now) return "reset"
  if (resetsAt - now < MINUTE_MS) return "resets in under a minute"
  return `resets in ${timeLeftWords(resetsAt, now)}`
}

export function isStale(at: number, now: number): boolean {
  return now - at > STALE_AFTER_MS
}

const WINDOWS: readonly { key: LimitWindowName; label: string; name: string }[] = [
  { key: "fiveHour", label: "5 h", name: "5-hour" },
  { key: "sevenDay", label: "week", name: "Weekly" },
]

// "Claude usage" when the owner is known, else plain "Usage".
export function usageHeading(owner: string | null): string {
  return owner ? `${owner} usage` : "Usage"
}

export interface LimitPart {
  label: string
  name: string
  percent: number
  resets: string
  left: string
}

// Null when nothing current is known, so the line stays hidden.
export function limitParts(limits: UsageLimits | null, now: number): { windows: LimitPart[]; stale: string | null } | null {
  if (limits === null) return null
  const windows: LimitPart[] = []
  for (const { key, label, name } of WINDOWS) {
    const window = limits[key]
    if (window === null) continue
    // A window past its reset has started fresh.
    if (window.resetsAt <= now) windows.push({ label, name, percent: 0, resets: "reset", left: "reset" })
    else windows.push({ label, name, percent: Math.round(window.percent), resets: resetsInWords(window.resetsAt, now), left: timeLeftWords(window.resetsAt, now) })
  }
  if (windows.length === 0) return null
  return { windows, stale: isStale(limits.at, now) ? `${durationWords(now - limits.at)} old` : null }
}

export function alertText(alert: UsageAlert): string {
  if (alert.kind === "context") {
    return `${alert.agentName}'s context is ${alert.threshold}% full`
  }
  const name = WINDOWS.find((window) => window.key === alert.window)?.name ?? alert.window
  // An alert saved before accounts were named has no owner.
  if (alert.owner) return `${alert.owner} ${name.toLowerCase()} usage limit is ${alert.threshold}% used`
  return `${name} usage limit is ${alert.threshold}% used`
}

export interface AlertNotifyInput {
  enabled: boolean
  hidden: boolean
  openSpaceId: string | null
  onActivity: boolean
  notified: ReadonlySet<string>
  alert: UsageAlert
}

export function shouldNotifyAlert({ enabled, hidden, notified, alert }: AlertNotifyInput): boolean {
  if (!enabled || notified.has(alert.id)) return false
  // Only while the Got6 window is not focused: inside the app the alert already shows.
  return hidden
}

export function activityIsEmpty(items: number, alerts: number): boolean {
  return items === 0 && alerts === 0
}

export type WithAlerts<Row> = { kind: "row"; row: Row } | { kind: "alert"; alert: UsageAlert }
export type WithLines<Row, Line> = { kind: "row"; row: Row } | { kind: "line"; line: Line }

// Rows without a time (dividers) stay with the message they lead into.
export function interleaveLines<Row, Line>(rows: readonly Row[], lines: readonly Line[], atOf: (row: Row) => number | null, lineAt: (line: Line) => number): WithLines<Row, Line>[] {
  const pending = [...lines].sort((a, b) => lineAt(a) - lineAt(b))
  const out: WithLines<Row, Line>[] = []
  let lead: Row[] = []
  for (const row of rows) {
    const at = atOf(row)
    if (at === null) {
      lead.push(row)
      continue
    }
    while (pending.length > 0 && lineAt(pending[0]) < at) {
      const line = pending.shift()
      if (line !== undefined) out.push({ kind: "line", line })
    }
    for (const held of [...lead, row]) out.push({ kind: "row", row: held })
    lead = []
  }
  for (const held of lead) out.push({ kind: "row", row: held })
  for (const line of pending) out.push({ kind: "line", line })
  return out
}

export function interleaveAlerts<Row>(rows: readonly Row[], alerts: readonly UsageAlert[], atOf: (row: Row) => number | null): WithAlerts<Row>[] {
  return interleaveLines(rows, alerts, atOf, (alert) => alert.at).map((item): WithAlerts<Row> => (item.kind === "row" ? item : { kind: "alert", alert: item.line }))
}
