import { isRecord } from "../../shared/guards.js"
import type { PortInfo, ProcInfo } from "./processList.js"
import { shortCommand } from "../../shared/shortCommand.js"

// The records of processes agents left behind, and the rules on them. Pure: no clock, no process list of its own.

export const IDLE_LIMIT_MS = 30 * 60_000
export const GRACE_MS = 60_000

export type StopReason = "idle" | "ended"

export interface Tracked {
  pid: number
  ppid: number
  startMs: number
  command: string
  folder: string
  ports: number[]
  // The agent's pane id and name; a reused pane id with another name is another agent.
  agentId: string
  agentName: string
  firstSeen: number
  kept: boolean
  // When it will be stopped; null when nothing is planned.
  stopAt: number | null
  stopReason: StopReason | null
  // Found alive at start with its agent gone: only a click stops it.
  orphan: boolean
}

export interface AgentView {
  name: string
  running: boolean
  // How long it has been idle; null when it is not.
  idleMs: number | null
}

export const keyOf = (proc: { pid: number; startMs: number }): string => `${proc.pid}:${proc.startMs}`
export const isSameProcess = (list: readonly ProcInfo[], proc: { pid: number; startMs: number }): ProcInfo | undefined => list.find((candidate) => candidate.pid === proc.pid && candidate.startMs === proc.startMs)

export interface Found {
  proc: ProcInfo
  agentId: string
  agentName: string
  folder: string
}

const portsOf = (ports: readonly PortInfo[], pid: number): number[] => [...new Set(ports.filter((port) => port.pid === pid).map((port) => port.port))].sort((a, b) => a - b)

// Records whose process is gone are dropped; the rest get their ports again; new finds are added.
export function mergeFound(records: readonly Tracked[], found: readonly Found[], list: readonly ProcInfo[], ports: readonly PortInfo[], now: number): Tracked[] {
  const out: Tracked[] = []
  for (const record of records) {
    if (isSameProcess(list, record) !== undefined) out.push({ ...record, ports: portsOf(ports, record.pid) })
  }
  for (const item of found) {
    if (out.some((record) => keyOf(record) === keyOf(item.proc))) continue
    out.push({ pid: item.proc.pid, ppid: item.proc.ppid, startMs: item.proc.startMs, command: item.proc.command, folder: item.folder, ports: portsOf(ports, item.proc.pid), agentId: item.agentId, agentName: item.agentName, firstSeen: now, kept: false, stopAt: null, stopReason: null, orphan: false })
  }
  return out
}

// What is due: an ended agent's processes (kept or not) and an idle agent's unkept ones. The first time, a stop is only planned (the notice);
// the stop itself comes once its time has passed. A reason that no longer holds clears the plan.
export function planStops(records: readonly Tracked[], agents: ReadonlyMap<string, AgentView>, now: number, idleLimitMs = IDLE_LIMIT_MS, graceMs = GRACE_MS): { records: Tracked[]; stop: Tracked[] } {
  const stop: Tracked[] = []
  const next = records.map((record): Tracked => {
    if (record.orphan) return record
    const agent = agents.get(record.agentId)
    // Ended means gone from the list (or its pane reused); an engine that exited is only idle, since a message resumes it.
    const reason: StopReason | null = agent === undefined || agent.name !== record.agentName ? "ended" : !record.kept && agent.idleMs !== null && agent.idleMs >= idleLimitMs ? "idle" : null
    if (reason === null) return record.stopAt === null ? record : { ...record, stopAt: null, stopReason: null }
    if (record.stopAt === null || record.stopReason !== reason) return { ...record, stopAt: now + graceMs, stopReason: reason }
    if (record.stopAt <= now) stop.push(record)
    return record
  })
  return { records: next, stop }
}

// Keep: no more asking while the agent runs; the process's tracked children are kept with it. Refused for a process already due to stop because its agent ended.
export function keepRecord(records: readonly Tracked[], target: { pid: number; startMs: number }): Tracked[] {
  const root = records.find((record) => keyOf(record) === keyOf(target))
  if (root === undefined || root.orphan || root.stopReason === "ended") return [...records]
  const keys = new Set([keyOf(root)])
  const pids = new Set([root.pid])
  for (let grew = true; grew; ) {
    grew = false
    for (const record of records) {
      if (!keys.has(keyOf(record)) && pids.has(record.ppid) && record.startMs >= root.startMs && !record.orphan && record.stopReason !== "ended") {
        keys.add(keyOf(record))
        pids.add(record.pid)
        grew = true
      }
    }
  }
  return records.map((record) => (keys.has(keyOf(record)) ? { ...record, kept: true, stopAt: null, stopReason: null } : record))
}

export const without = (records: readonly Tracked[], targets: readonly { pid: number; startMs: number }[]): Tracked[] => {
  const keys = new Set(targets.map(keyOf))
  return records.filter((record) => !keys.has(keyOf(record)))
}

// At start: still alive with the same id and start time means its agent is gone.
export function markOrphans(records: readonly Tracked[], list: readonly ProcInfo[]): Tracked[] {
  return records.filter((record) => isSameProcess(list, record) !== undefined).map((record) => ({ ...record, orphan: true, stopAt: null, stopReason: null }))
}

// Idle since when, per agent: set when it turns idle or its engine is not running, cleared when it works again.
export function updateIdle(since: ReadonlyMap<string, number>, agents: readonly { paneId: string; status: string }[], now: number, running?: ReadonlySet<string>): Map<string, number> {
  const out = new Map<string, number>()
  for (const agent of agents) {
    if (agent.status === "idle" || agent.status === "done" || (running !== undefined && !running.has(agent.paneId))) out.set(agent.paneId, since.get(agent.paneId) ?? now)
  }
  return out
}

export function agentViews(agents: readonly { paneId: string; name: string }[], running: ReadonlySet<string>, idleSince: ReadonlyMap<string, number>, now: number): Map<string, AgentView> {
  const out = new Map<string, AgentView>()
  for (const agent of agents) {
    const since = idleSince.get(agent.paneId)
    out.set(agent.paneId, { name: agent.name, running: running.has(agent.paneId), idleMs: since === undefined ? null : now - since })
  }
  return out
}

// "Stopping vite :5173 in 60 s"; null when nothing is planned.
export function noticeText(record: Tracked, now: number): string | null {
  if (record.stopAt === null) return null
  const ports = record.ports.map((port) => ` :${port}`).join("")
  return `Stopping ${shortCommand(record.command)}${ports} in ${Math.max(0, Math.ceil((record.stopAt - now) / 1000))} s`
}

export function isTracked(value: unknown): value is Tracked {
  if (!isRecord(value)) return false
  const num = (key: string): boolean => typeof value[key] === "number" && Number.isFinite(value[key])
  const str = (key: string): boolean => typeof value[key] === "string"
  return num("pid") && num("ppid") && num("startMs") && num("firstSeen") && str("command") && str("folder") && str("agentId") && str("agentName") && Array.isArray(value.ports) && value.ports.every((port) => typeof port === "number") && typeof value.kept === "boolean" && typeof value.orphan === "boolean" && (value.stopAt === null || typeof value.stopAt === "number") && (value.stopReason === null || value.stopReason === "idle" || value.stopReason === "ended")
}
