import type { PortInfo, ProcInfo } from "./processList.js"

// Which processes an agent's commands left behind. Pure: works on lists it is given.

// A child that starts this soon after the engine belongs to the engine (its MCP servers and such).
export const ENGINE_SETTLE_MS = 30_000
// Without a listening port, a process must have lived this long to count.
export const MIN_AGE_MS = 60_000

const WRAPPERS = new Set(["cmd", "conhost", "openconsole", "powershell", "pwsh", "bash", "sh", "zsh", "dash", "fish", "env", "timeout", "wsl"])
const HELPER = /(^|[\s\\/@])(mcp|mcp-server[\w-]*)([\s\\/.]|$)|modelcontextprotocol|--mcp-config|--mcp\b/i

// The shells an agent's command tools run in: what starts under them is the agent's work, never the engine's own.
const TOOL_SHELLS = new Set(["bash", "sh", "zsh", "dash", "fish", "powershell", "pwsh"])
const baseName = (name: string): string => name.toLowerCase().replace(/\.exe$/, "")
export const isWrapper = (proc: ProcInfo): boolean => WRAPPERS.has(baseName(proc.name))

// A child counts only if it started after its parent: a reused parent id then cannot pull in strangers.
export function descendantsOf(list: readonly ProcInfo[], root: ProcInfo): ProcInfo[] {
  const byParent = new Map<number, ProcInfo[]>()
  for (const proc of list) byParent.set(proc.ppid, [...(byParent.get(proc.ppid) ?? []), proc])
  const out: ProcInfo[] = []
  const seen = new Set<number>([root.pid])
  const queue = [root]
  for (let parent = queue.shift(); parent !== undefined; parent = queue.shift()) {
    for (const child of byParent.get(parent.pid) ?? []) {
      if (seen.has(child.pid) || child.startMs < parent.startMs) continue
      seen.add(child.pid)
      out.push(child)
      queue.push(child)
    }
  }
  return out
}

// descendants: of the engine process, parents first. Engine children and everything under them are the agent's own.
export function leftoversOf(descendants: readonly ProcInfo[], engine: ProcInfo, ports: readonly PortInfo[], now: number): ProcInfo[] {
  const owned = new Set<number>()
  for (const proc of descendants) {
    const early = proc.ppid === engine.pid && proc.startMs - engine.startMs <= ENGINE_SETTLE_MS && !TOOL_SHELLS.has(baseName(proc.name))
    if (early || (proc.ppid === engine.pid && HELPER.test(proc.command)) || owned.has(proc.ppid)) owned.add(proc.pid)
  }
  const listening = new Set(ports.map((port) => port.pid))
  return descendants.filter((proc) => !owned.has(proc.pid) && !isWrapper(proc) && (listening.has(proc.pid) || now - proc.startMs >= MIN_AGE_MS))
}

// The roots only: what the owner sees and stops; its children go with it.
export function topLevel<T extends { pid: number; ppid: number }>(procs: readonly T[]): T[] {
  const pids = new Set(procs.map((proc) => proc.pid))
  return procs.filter((proc) => !pids.has(proc.ppid))
}

// The process and everything under it, children first.
export function treeOf(list: readonly ProcInfo[], root: ProcInfo): ProcInfo[] {
  return [...descendantsOf(list, root).reverse(), root]
}
