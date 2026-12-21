import { isRecord } from "../../src/shared/guards.js"
import type { SpaceUsage, SpaceUsageReadout, UsageRange } from "../../src/server/usage/spaceUsage.js"
import { isReadoutAgent } from "./tokenReadoutView.js"
import { memText, type AgentUsage, type ResourceReport, type UsageRow } from "./resourceView.js"

function isSpaceUsage(value: unknown): value is SpaceUsage {
  return (
    isRecord(value) &&
    (value.spaceId === null || typeof value.spaceId === "string") &&
    typeof value.label === "string" &&
    typeof value.tokens === "number" &&
    (value.usd === null || typeof value.usd === "number") &&
    typeof value.partial === "boolean" &&
    Array.isArray(value.buckets) &&
    value.buckets.every((bucket) => typeof bucket === "number") &&
    Array.isArray(value.agents) &&
    value.agents.every(isReadoutAgent)
  )
}

// The per-space part of the token readout; null when it is missing or broken.
export function readSpaceUsage(body: unknown): SpaceUsageReadout | null {
  const spaces = isRecord(body) ? body.spaces : null
  if (!isRecord(spaces) || !Array.isArray(spaces.today) || !Array.isArray(spaces.week)) return null
  const { today, week } = spaces
  return today.every(isSpaceUsage) && week.every(isSpaceUsage) ? { today, week } : null
}

// Bar heights in percent, the tallest at 100; all zero when there is nothing.
export function chartHeights(buckets: readonly number[]): number[] {
  const max = Math.max(0, ...buckets)
  return buckets.map((value) => (max === 0 ? 0 : Math.max(value > 0 ? 4 : 0, Math.round((value / max) * 100))))
}

// "Per hour, today" / "Per day, 7 days"
export function chartLabel(range: UsageRange): string {
  return range === "today" ? "Per hour, today" : "Per day, 7 days"
}

export interface ChartTick {
  // Where the label sits, as a percent of the chart's width.
  left: number
  label: string
}

const TICK_HOURS = [0, 6, 12, 18]

// A few hour labels under the hourly chart ("00", "06", "12", "18"); none under the daily one.
export function chartTicks(range: UsageRange, bucketCount: number): ChartTick[] {
  if (range !== "today" || bucketCount < 24) return []
  return TICK_HOURS.map((hour) => ({ left: (hour / bucketCount) * 100, label: String(hour).padStart(2, "0") }))
}

// Agent bars are measured against the biggest agent of the same space.
export function agentBarPercent(group: Pick<SpaceUsage, "agents">, tokens: number): number {
  const max = Math.max(0, ...group.agents.map((agent) => agent.tokens))
  return max === 0 ? 0 : Math.round((tokens / max) * 100)
}

export const NOT_KNOWN_NOTE = "project not known"

export interface ResourceRow extends UsageRow {
  key: string
  label: string
}

// Memory, CPU and processes per space, from the agents' own readings, then what is left of the total as "Got6".
export function resourceRows(report: ResourceReport, spaceOf: ReadonlyMap<string, { id: string; label: string }>, closedLabel: string, gotLabel = "Got6"): ResourceRow[] {
  const groups = new Map<string, ResourceRow>()
  const add = (key: string, label: string, agent: AgentUsage): void => {
    const row = groups.get(key) ?? { key, label, memBytes: 0, cpuPercent: 0, processes: 0 }
    row.memBytes += agent.memBytes
    row.cpuPercent += agent.cpuPercent
    row.processes += agent.processes
    groups.set(key, row)
  }
  for (const agent of report.agents) {
    const space = spaceOf.get(agent.paneId)
    if (space === undefined) add("closed", closedLabel, agent)
    else add(space.id, space.label, agent)
  }
  const rows = [...groups.values()].sort((a, b) => (a.key === "closed" ? 1 : 0) - (b.key === "closed" ? 1 : 0) || b.memBytes - a.memBytes)
  const sum = (pick: (row: UsageRow) => number): number => rows.reduce((total, row) => total + pick(row), 0)
  const own: ResourceRow = {
    key: "got6",
    label: gotLabel,
    memBytes: Math.max(0, report.total.memBytes - sum((row) => row.memBytes)),
    cpuPercent: Math.max(0, report.total.cpuPercent - sum((row) => row.cpuPercent)),
    processes: Math.max(0, report.total.processes - sum((row) => row.processes)),
  }
  return [...rows, own]
}

// "812 MB · 35% CPU · 4 processes", the same wording as the old readout.
export function rowText(row: UsageRow): string {
  return `${memText(row.memBytes)} · ${row.cpuPercent}% CPU · ${row.processes} ${row.processes === 1 ? "process" : "processes"}`
}

// The low-memory line from /api/low-resources; null when nothing is low or the reply is broken.
export function readLowResources(body: unknown): string | null {
  return isRecord(body) && typeof body.line === "string" && body.line !== "" ? body.line : null
}
