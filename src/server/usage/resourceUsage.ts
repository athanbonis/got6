// Memory and CPU per agent, children included. Pure: works on lists it is given.

export interface ResProc {
  pid: number
  ppid: number
  // Resident memory in bytes.
  rssBytes: number
  // CPU time used so far, in ms.
  cpuMs: number
}

export interface Usage {
  memBytes: number
  // Of one core, so a busy build can pass 100.
  cpuPercent: number
  processes: number
}

// Lines of: pid TAB parent TAB working set in bytes TAB CPU time in ms.
export function parseWindowsResources(text: string): ResProc[] {
  const out: ResProc[] = []
  for (const line of text.split(/\r?\n/)) {
    const [pid, ppid, rss, cpu] = line.split("\t").map(Number)
    if (![pid, ppid, rss, cpu].every(Number.isFinite) || pid <= 0) continue
    out.push({ pid, ppid, rssBytes: Math.max(0, rss), cpuMs: Math.max(0, cpu) })
  }
  return out
}

// "[[dd-]hh:]mm:ss[.ff]" as ps prints CPU time.
export function parseCpuTime(text: string): number | null {
  const match = /^(?:(\d+)-)?(?:(\d+):)?(\d+):(\d+(?:\.\d+)?)$/.exec(text)
  if (!match) return null
  const [days, hours, minutes, seconds] = [Number(match[1] ?? 0), Number(match[2] ?? 0), Number(match[3]), Number(match[4])]
  return Math.round((((days * 24 + hours) * 60 + minutes) * 60 + seconds) * 1000)
}

// ps -axo pid=,ppid=,rss=,time=   (rss in KB)
export function parseUnixResources(text: string): ResProc[] {
  const out: ResProc[] = []
  for (const line of text.split(/\r?\n/)) {
    const match = /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(\S+)\s*$/.exec(line)
    const cpu = match === null ? null : parseCpuTime(match[4])
    if (match === null || cpu === null) continue
    out.push({ pid: Number(match[1]), ppid: Number(match[2]), rssBytes: Number(match[3]) * 1024, cpuMs: cpu })
  }
  return out
}

// The root and everything under it. Each process is counted once, so a loop in the list cannot hang this.
export function treePids(list: readonly ResProc[], rootPid: number): Set<number> {
  const byParent = new Map<number, number[]>()
  for (const proc of list) byParent.set(proc.ppid, [...(byParent.get(proc.ppid) ?? []), proc.pid])
  const seen = new Set<number>()
  if (!list.some((proc) => proc.pid === rootPid)) return seen
  const queue = [rootPid]
  seen.add(rootPid)
  for (let pid = queue.shift(); pid !== undefined; pid = queue.shift()) {
    for (const child of byParent.get(pid) ?? []) {
      if (seen.has(child)) continue
      seen.add(child)
      queue.push(child)
    }
  }
  return seen
}

export interface Totals {
  memBytes: number
  cpuMs: number
  processes: number
}

export function totalsOf(list: readonly ResProc[], pids: ReadonlySet<number>): Totals {
  let memBytes = 0
  let cpuMs = 0
  let processes = 0
  for (const proc of list) {
    if (!pids.has(proc.pid)) continue
    memBytes += proc.rssBytes
    cpuMs += proc.cpuMs
    processes += 1
  }
  return { memBytes, cpuMs, processes }
}

// CPU over the time between two samples; a total that went down (a child ended) counts as 0.
export function cpuPercent(before: number | undefined, now: number, elapsedMs: number): number {
  if (before === undefined || elapsedMs <= 0) return 0
  return Math.round((Math.max(0, now - before) / elapsedMs) * 100)
}

export interface Roots {
  // Got6's own process.
  self: number
  // The agents' engine processes.
  agents: { paneId: string; pid: number }[]
}

export interface Reading {
  total: Usage
  agents: Record<string, Usage>
  totals: Record<string, number>
}

// total: Got6's process tree plus every agent tree (an engine that is not Got6's child still counts).
// prev: the CPU totals of the last reading, by key ("total" and pane ids).
export function readUsage(list: readonly ResProc[], roots: Roots, prev: Readonly<Record<string, number>>, elapsedMs: number): Reading {
  const totals: Record<string, number> = {}
  const agents: Record<string, Usage> = {}
  const all = treePids(list, roots.self)
  for (const agent of roots.agents) {
    const pids = treePids(list, agent.pid)
    for (const pid of pids) all.add(pid)
    const sum = totalsOf(list, pids)
    totals[agent.paneId] = sum.cpuMs
    agents[agent.paneId] = { memBytes: sum.memBytes, cpuPercent: cpuPercent(prev[agent.paneId], sum.cpuMs, elapsedMs), processes: sum.processes }
  }
  const sum = totalsOf(list, all)
  totals.total = sum.cpuMs
  return { total: { memBytes: sum.memBytes, cpuPercent: cpuPercent(prev.total, sum.cpuMs, elapsedMs), processes: sum.processes }, agents, totals }
}
