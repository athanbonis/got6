import os from "node:os"

// A short note when this computer is short of memory or busy, so the owner knows to run fewer agents. Agent-neutral.

const GB = 1024 ** 3
// Free memory under this, or under this share of all memory, is low.
export const LOW_FREE_BYTES = 1.5 * GB
export const LOW_FREE_SHARE = 0.1

export interface MachineLoad {
  freeBytes: number
  totalBytes: number
  // The 1-minute load average; 0 where the system has none (Windows).
  load1: number
  cores: number
}

const gb = (bytes: number): string => `${(bytes / GB).toFixed(1)} GB`

// null when nothing is low.
export function lowResourcesLine(load: MachineLoad): string | null {
  const memoryLow = load.totalBytes > 0 && (load.freeBytes < LOW_FREE_BYTES || load.freeBytes / load.totalBytes < LOW_FREE_SHARE)
  if (memoryLow) return `Memory is low: ${gb(load.freeBytes)} free. Fewer agents may run better.`
  if (load.cores > 0 && load.load1 > load.cores) return `The computer is busy: load ${load.load1.toFixed(1)} on ${load.cores} cores. Fewer agents may run better.`
  return null
}

export function realMachineLoad(): MachineLoad {
  return { freeBytes: os.freemem(), totalBytes: os.totalmem(), load1: os.loadavg()[0] ?? 0, cores: os.availableParallelism() }
}
