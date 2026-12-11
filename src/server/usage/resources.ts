import { run } from "../processes/processList.js"
import { parseUnixResources, parseWindowsResources, readUsage, type ResProc, type Roots, type Usage } from "./resourceUsage.js"

// The resources readout: samples the process list when the page asks (never on a timer), at most once per MIN_GAP_MS.
// Runs in the Got6 server only. A fixed command with no outside input, never a shell.

export const MIN_GAP_MS = 2000

export interface ResourceReport {
  total: Usage
  agents: { paneId: string; name: string; memBytes: number; cpuPercent: number; processes: number }[]
}

export interface ResourcesDeps {
  // null when the list cannot be read.
  sample: () => Promise<ResProc[] | null>
  self: number
  runs: () => { paneId: string; pid: number }[]
  names: () => { paneId: string; name: string }[]
  now?: () => number
}

export interface Resources {
  // null when nothing could be read yet.
  read(): Promise<ResourceReport | null>
}

export function createResources(deps: ResourcesDeps): Resources {
  const now = deps.now ?? Date.now
  let last: { at: number; report: ResourceReport; totals: Record<string, number> } | null = null
  let inFlight: Promise<ResourceReport | null> | null = null

  const measure = async (): Promise<ResourceReport | null> => {
    const list = await deps.sample()
    if (list === null) return last?.report ?? null
    const at = now()
    const roots: Roots = { self: deps.self, agents: deps.runs() }
    const reading = readUsage(list, roots, last?.totals ?? {}, last === null ? 0 : at - last.at)
    const names = deps.names()
    const report: ResourceReport = {
      total: reading.total,
      agents: roots.agents.flatMap((agent) => {
        const usage = reading.agents[agent.paneId]
        const name = names.find((candidate) => candidate.paneId === agent.paneId)?.name
        return usage === undefined || name === undefined ? [] : [{ paneId: agent.paneId, name, ...usage }]
      }),
    }
    last = { at, report, totals: reading.totals }
    return report
  }

  return {
    read() {
      if (last !== null && now() - last.at < MIN_GAP_MS) return Promise.resolve(last.report)
      inFlight ??= measure().finally(() => {
        inFlight = null
      })
      return inFlight
    },
  }
}

const WINDOWS_SCRIPT =
  'Get-CimInstance Win32_Process | ForEach-Object { ($_.ProcessId, $_.ParentProcessId, $_.WorkingSetSize, [math]::Round(($_.KernelModeTime + $_.UserModeTime) / 10000)) -join "`t" }'

export function realResourceSample(platform: NodeJS.Platform = process.platform): () => Promise<ResProc[] | null> {
  if (platform === "win32") {
    return async () => {
      const text = await run("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", WINDOWS_SCRIPT])
      return text === null ? null : parseWindowsResources(text)
    }
  }
  return async () => {
    const text = await run("ps", ["-axo", "pid=,ppid=,rss=,time="])
    return text === null ? null : parseUnixResources(text)
  }
}
