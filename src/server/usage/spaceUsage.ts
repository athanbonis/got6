import type { CacheWrite } from "../../shared/prices.js"
import { periodCost, type DetailRecord } from "./costReadout.js"
import type { ReadoutAgent, TokenReadout, UsageRecord } from "./tokenReadout.js"

// Tokens per space for the Usage page: totals, an estimated cost, a small chart and the agents under each space.
// Charts come from the `at` times of the usage lines in the activity logs. Agent-neutral.

export type UsageRange = "today" | "week"

export interface SpaceUsage {
  // null: the space is not known (an old log without a space, or a space that is gone).
  spaceId: string | null
  label: string
  // Fresh tokens (input + output).
  tokens: number
  usd: number | null
  partial: boolean
  // 24 hourly values for today, 7 daily values (oldest first) for the week.
  buckets: number[]
  agents: ReadoutAgent[]
}

export interface SpaceUsageReadout {
  today: SpaceUsage[]
  week: SpaceUsage[]
}

export interface SpaceUsageInput {
  records: readonly UsageRecord[]
  details: readonly DetailRecord[]
  readout: TokenReadout
  // The space an agent belongs to; null when not known.
  spaceOf: (paneId: string) => string | null
  // The name of a space that exists now; null when it is gone.
  labelOf: (spaceId: string) => string | null
  modelOf: (paneId: string) => string | null
  cacheTtl: CacheWrite
  now: number
}

export const CLOSED_GROUP_LABEL = "Closed agents"
const DAYS = 7
const HOURS = 24

function startOfDay(now: number, back: number): number {
  const d = new Date(now)
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() - back).getTime()
}

// Fresh tokens per local hour (today) or per local day (the last 7 days, oldest first), over the records in the range.
export function bucketTokens(records: readonly { at: number; fresh: number }[], range: UsageRange, now: number): number[] {
  const from = startOfDay(now, range === "today" ? 0 : DAYS - 1)
  const out = Array.from({ length: range === "today" ? HOURS : DAYS }, () => 0)
  for (const record of records) {
    if (record.at < from || record.at > now) continue
    const at = new Date(record.at)
    const index = range === "today" ? at.getHours() : Math.round((new Date(at.getFullYear(), at.getMonth(), at.getDate()).getTime() - from) / 86_400_000)
    if (index >= 0 && index < out.length) out[index] += record.fresh
  }
  return out
}

export function spaceUsage(input: SpaceUsageInput): SpaceUsageReadout {
  const keyOf = (paneId: string): string | null => {
    const id = input.spaceOf(paneId)
    return id !== null && input.labelOf(id) !== null ? id : null
  }
  const period = (range: UsageRange): SpaceUsage[] => {
    const from = startOfDay(input.now, range === "today" ? 0 : DAYS - 1)
    const inRange = <T extends { at: number }>(list: readonly T[]): T[] => list.filter((record) => record.at >= from && record.at <= input.now)
    const records = inRange(input.records)
    const details = inRange(input.details)
    const agents = input.readout[range].agents
    const keys = new Set<string | null>(agents.map((agent) => keyOf(agent.paneId)))
    const groups = [...keys].map((key): SpaceUsage => {
      const mine = <T extends { paneId: string }>(list: readonly T[]): T[] => list.filter((record) => keyOf(record.paneId) === key)
      const own = mine(records)
      const cost = periodCost(mine(details), input.modelOf, input.cacheTtl)
      return {
        spaceId: key,
        label: key === null ? CLOSED_GROUP_LABEL : (input.labelOf(key) ?? CLOSED_GROUP_LABEL),
        tokens: own.reduce((sum, record) => sum + record.fresh, 0),
        usd: cost.usd,
        partial: cost.partial,
        buckets: bucketTokens(own, range, input.now),
        agents: mine(agents),
      }
    })
    // Biggest first; the group of unknown space always last.
    return groups.sort((a, b) => (a.spaceId === null ? 1 : 0) - (b.spaceId === null ? 1 : 0) || b.tokens - a.tokens || a.label.localeCompare(b.label))
  }
  return { today: period("today"), week: period("week") }
}
