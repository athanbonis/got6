import { stepOfLine } from "./activityLog.js"

// Who used the tokens, from the activity logs. Fresh tokens are input plus output (uncached); cache reads are kept apart,
// never mixed into the shares. Agent-neutral.

export interface UsageRecord {
  paneId: string
  // Epoch ms.
  at: number
  fresh: number
  cacheRead: number
}

export interface ReadoutAgent {
  paneId: string
  label: string
  tokens: number
  percent: number
  lead: boolean
}

export interface ReadoutPeriod {
  // Fresh tokens of every agent.
  total: number
  // null when there is no lead.
  lead: { tokens: number; percent: number } | null
  agents: ReadoutAgent[]
  cacheReads: number
}

export interface TokenReadout {
  today: ReadoutPeriod
  week: ReadoutPeriod
}

export interface ReadoutInput {
  records: readonly UsageRecord[]
  leadPaneId: string | null
  // Names of agents that are known now; others are closed.
  names: ReadonlyMap<string, string>
  now: number
}

const DAYS = 7
const LEAD_LABEL = "Lead"
const CLOSED_LABEL = "Closed agent"

function count(value: number | null | undefined): number {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? Math.round(value) : 0
}

// The usage records in one agent's log lines; old records without cache figures count 0 cache.
export function usageRecordsOf(paneId: string, lines: readonly string[]): UsageRecord[] {
  const out: UsageRecord[] = []
  for (const raw of lines) {
    if (!raw.includes('"usage"')) continue
    const line = stepOfLine(raw)
    if (line === null || line.step.kind !== "usage") continue
    const at = Date.parse(line.at)
    if (!Number.isFinite(at)) continue
    const { inputTokens, outputTokens, cacheReadTokens } = line.step
    out.push({ paneId, at, fresh: count(inputTokens) + count(outputTokens), cacheRead: count(cacheReadTokens) })
  }
  return out
}

function startOfDay(now: number, back: number): number {
  const d = new Date(now)
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() - back).getTime()
}

const percentOf = (part: number, whole: number): number => (whole === 0 ? 0 : Math.round((part / whole) * 100))

export function tokenReadout(input: ReadoutInput): TokenReadout {
  // Closed agents get the same label every time: numbered by pane id over all records.
  const closed = [...new Set(input.records.map((record) => record.paneId).filter((id) => !input.names.has(id) && id !== input.leadPaneId))].sort()
  const label = (paneId: string): string => input.names.get(paneId) ?? (paneId === input.leadPaneId ? LEAD_LABEL : `${CLOSED_LABEL} ${closed.indexOf(paneId) + 1}`)
  const period = (from: number): ReadoutPeriod => {
    const perAgent = new Map<string, number>()
    let total = 0
    let cacheReads = 0
    for (const record of input.records) {
      if (record.at < from || record.at > input.now) continue
      total += record.fresh
      cacheReads += record.cacheRead
      perAgent.set(record.paneId, (perAgent.get(record.paneId) ?? 0) + record.fresh)
    }
    const agents = [...perAgent]
      .map(([paneId, tokens]): ReadoutAgent => ({ paneId, label: label(paneId), tokens, percent: percentOf(tokens, total), lead: paneId === input.leadPaneId }))
      .sort((a, b) => b.tokens - a.tokens || a.label.localeCompare(b.label))
    const leadTokens = input.leadPaneId === null ? 0 : (perAgent.get(input.leadPaneId) ?? 0)
    return { total, lead: input.leadPaneId === null ? null : { tokens: leadTokens, percent: percentOf(leadTokens, total) }, agents, cacheReads }
  }
  return { today: period(startOfDay(input.now, 0)), week: period(startOfDay(input.now, DAYS - 1)) }
}
