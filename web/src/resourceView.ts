import { isRecord } from "../../src/shared/guards.js"

export interface UsageRow {
  memBytes: number
  cpuPercent: number
  processes: number
}
export interface AgentUsage extends UsageRow {
  paneId: string
  name: string
}
export interface ResourceReport {
  total: UsageRow
  agents: AgentUsage[]
  // Agents asleep now and the memory their stopped processes held (as measured before each stopped); left out when none sleep.
  hibernated?: { count: number; savedBytes: number; unknown: number }
}

const num = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value) && value >= 0

function isUsage(value: unknown): value is UsageRow {
  return isRecord(value) && num(value.memBytes) && num(value.cpuPercent) && num(value.processes)
}

function isAgent(value: unknown): value is AgentUsage {
  return isRecord(value) && typeof value.paneId === "string" && typeof value.name === "string" && isUsage(value)
}

// null when the reply is not the expected shape (or the server could not read anything).
export function readResources(body: unknown): ResourceReport | null {
  if (!isRecord(body) || !isRecord(body.report)) return null
  const { total, agents } = body.report
  if (!isUsage(total) || !Array.isArray(agents) || !agents.every(isAgent)) return null
  const slept = body.hibernated
  const hibernated = isRecord(slept) && num(slept.count) && num(slept.savedBytes) && num(slept.unknown) ? { count: slept.count, savedBytes: slept.savedBytes, unknown: slept.unknown } : undefined
  return hibernated === undefined ? { total, agents } : { total, agents, hibernated }
}

// "2 asleep, about 600 MB freed"; "1 asleep, memory not measured"; null when none sleep.
export function sleptText(hibernated: ResourceReport["hibernated"]): string | null {
  if (hibernated === undefined || hibernated.count === 0) return null
  const measured = hibernated.count - hibernated.unknown
  const freed = measured === 0 ? "memory not measured" : `about ${memText(hibernated.savedBytes)} freed${hibernated.unknown > 0 ? `, ${hibernated.unknown} not measured` : ""}`
  return `${hibernated.count} asleep, ${freed}`
}

// "812 MB", "1.4 GB"
export function memText(bytes: number): string {
  const mb = bytes / (1024 * 1024)
  return mb >= 1024 ? `${(mb / 1024).toFixed(1)} GB` : `${Math.round(mb)} MB`
}

// "812 MB · 35% CPU · 4 processes"
export function usageText(usage: UsageRow): string {
  return `${memText(usage.memBytes)} · ${usage.cpuPercent}% CPU · ${usage.processes} ${usage.processes === 1 ? "process" : "processes"}`
}

// "CPU 12% · 340 MB"; null when the agent has no reading.
export function cardUsageLine(report: ResourceReport | null, paneId: string): string | null {
  const agent = report?.agents.find((item) => item.paneId === paneId)
  return agent === undefined ? null : `CPU ${agent.cpuPercent}% · ${memText(agent.memBytes)}`
}
