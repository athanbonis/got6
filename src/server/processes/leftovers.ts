import { execFile } from "node:child_process"
import path from "node:path"
import { isRecord } from "../../shared/guards.js"
import { readOptional, writeAtomically } from "../core/folders.js"
import { agentViews, isSameProcess, isTracked, keepRecord, keyOf, markOrphans, mergeFound, noticeText, planStops, updateIdle, without, type Found, type Tracked } from "./leftoverState.js"
import type { ProcInfo, ProcessTools } from "./processList.js"
import { descendantsOf, leftoversOf, topLevel, treeOf } from "./processTree.js"

// Tracks what agents' commands leave running, in <data>/processes.json. See leftoverState.ts for the rules.

export const LEFTOVERS_FILE = "processes.json"
export const CHECK_MS = 15_000

export interface LeftoverDeps {
  // Got6's data folder.
  dir: string
  tools: ProcessTools
  // The agents with a running engine process.
  runs: () => { paneId: string; pid: number }[]
  // null while the agent list is not known yet: nothing is decided then.
  agents: () => { paneId: string; name: string; status: string; cwd: string }[] | null
  // Ends these processes, children first.
  kill: (tree: readonly ProcInfo[]) => Promise<void>
  now?: () => number
}

export interface LeftoverItem {
  pid: number
  startMs: number
  command: string
  folder: string
  ports: number[]
  agentId: string
  agentName: string
  firstSeen: number
  kept: boolean
  // "Stopping vite :5173 in 60 s" while a stop is planned; keepable says whether Keep is offered.
  notice: string | null
  keepable: boolean
}

export interface Leftovers {
  // Reads the file, and marks what is still alive as orphans: their agents are gone.
  open(): Promise<void>
  check(): Promise<void>
  running(): LeftoverItem[]
  orphans(): LeftoverItem[]
  // False when it is not the same process any more (gone or its id reused): nothing was done.
  keep(target: { pid: number; startMs: number }): Promise<boolean>
  stop(target: { pid: number; startMs: number }): Promise<boolean>
  // Stops these orphans; the ones that are no longer the same process are skipped.
  stopOrphans(targets: readonly { pid: number; startMs: number }[]): Promise<number>
  // Stops these, running or orphaned, but only what Got6 tracks and only if still the same process. Returns how many.
  stopTracked(targets: readonly { pid: number; startMs: number }[]): Promise<number>
  // Forgets them without stopping.
  leaveOrphans(targets: readonly { pid: number; startMs: number }[]): Promise<void>
  // The agent still has this record (same pane, same name).
  agentOf(target: { pid: number; startMs: number }): { agentId: string; agentName: string } | null
}

export function createLeftovers(deps: LeftoverDeps): Leftovers {
  const now = deps.now ?? Date.now
  const file = path.join(deps.dir, LEFTOVERS_FILE)
  let records: Tracked[] = []
  let idleSince = new Map<string, number>()
  let busy = false

  const save = async (): Promise<void> => {
    await writeAtomically(file, JSON.stringify({ version: 1, processes: records }, null, 2)).catch(() => undefined)
  }
  const item = (record: Tracked): LeftoverItem => ({ pid: record.pid, startMs: record.startMs, command: record.command, folder: record.folder, ports: record.ports, agentId: record.agentId, agentName: record.agentName, firstSeen: record.firstSeen, kept: record.kept, notice: noticeText(record, now()), keepable: record.stopReason !== "ended" })
  // Rechecks the pid and start time on a fresh list, so a reused pid is never hit.
  const stopOne = async (target: { pid: number; startMs: number }): Promise<boolean> => {
    const list = await deps.tools.processes()
    const proc = list === null ? undefined : isSameProcess(list, target)
    records = without(records, [target])
    if (list === null || proc === undefined) return false
    const tree = treeOf(list, proc)
    records = without(records, tree)
    await deps.kill(tree)
    return true
  }

  return {
    async open() {
      const text = await readOptional(file)
      let stored: Tracked[] = []
      try {
        const parsed: unknown = text === null ? null : JSON.parse(text)
        stored = isRecord(parsed) && Array.isArray(parsed.processes) ? parsed.processes.filter(isTracked) : []
      } catch {
        stored = []
      }
      const list = await deps.tools.processes()
      records = list === null ? stored.map((record) => ({ ...record, orphan: true })) : markOrphans(stored, list)
      await save()
    },
    async check() {
      if (busy || (records.length === 0 && deps.runs().length === 0)) return
      busy = true
      try {
        const agents = deps.agents()
        if (agents === null) return
        const list = await deps.tools.processes()
        if (list === null) return
        const ports = await deps.tools.ports()
        const at = now()
        const runs = deps.runs()
        const found: Found[] = []
        for (const run of runs) {
          const engine = list.find((proc) => proc.pid === run.pid)
          const agent = agents.find((candidate) => candidate.paneId === run.paneId)
          if (engine === undefined || agent === undefined) continue
          for (const proc of leftoversOf(descendantsOf(list, engine), engine, ports, at)) found.push({ proc, agentId: agent.paneId, agentName: agent.name, folder: agent.cwd })
        }
        const running = new Set(runs.map((run) => run.paneId))
        idleSince = updateIdle(idleSince, agents, at, running)
        const views = agentViews(agents, running, idleSince, at)
        const planned = planStops(mergeFound(records, found, list, ports, at), views, at)
        records = planned.records
        for (const record of planned.stop) if (records.some((candidate) => keyOf(candidate) === keyOf(record))) await stopOne(record)
        await save()
      } finally {
        busy = false
      }
    },
    running: () => topLevel(records.filter((record) => !record.orphan)).map(item),
    orphans: () => records.filter((record) => record.orphan).map(item),
    async keep(target) {
      const list = await deps.tools.processes()
      if (list === null || isSameProcess(list, target) === undefined) {
        records = without(records, [target])
        await save()
        return false
      }
      records = keepRecord(records, target)
      await save()
      return true
    },
    async stop(target) {
      const done = await stopOne(target)
      await save()
      return done
    },
    async stopOrphans(targets) {
      let stopped = 0
      for (const target of targets) {
        const record = records.find((candidate) => keyOf(candidate) === keyOf(target))
        if (record?.orphan === true && (await stopOne(target))) stopped += 1
      }
      await save()
      return stopped
    },
    async stopTracked(targets) {
      let stopped = 0
      for (const target of targets) {
        if (records.some((candidate) => keyOf(candidate) === keyOf(target)) && (await stopOne(target))) stopped += 1
      }
      await save()
      return stopped
    },
    async leaveOrphans(targets) {
      records = without(records, targets.filter((target) => records.some((record) => record.orphan && keyOf(record) === keyOf(target))))
      await save()
    },
    agentOf(target) {
      const record = records.find((candidate) => keyOf(candidate) === keyOf(target))
      return record === undefined ? null : { agentId: record.agentId, agentName: record.agentName }
    },
  }
}

// Windows: taskkill /T /F on the root. Elsewhere each process gets SIGTERM, children first. Arguments are numbers only; no shell.
export function killTree(tree: readonly ProcInfo[]): Promise<void> {
  const root = tree.at(-1)
  if (root === undefined) return Promise.resolve()
  if (process.platform === "win32") {
    return new Promise((resolve) => {
      execFile("taskkill", ["/pid", String(root.pid), "/T", "/F"], { windowsHide: true, timeout: 5000 }, () => resolve())
    })
  }
  for (const proc of tree) {
    try {
      process.kill(proc.pid, "SIGTERM")
    } catch {
      // Already gone.
    }
  }
  return Promise.resolve()
}
