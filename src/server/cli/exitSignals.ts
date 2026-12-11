import { runAll } from "../processes/treeKill.js"

// The part of process the exit wiring uses.
export interface ExitProcess {
  on(event: string, listener: () => void): unknown
  exit(code: number): void
}

// The signals that stop Got6: Ctrl+C, a close and a hang-up (Ctrl+Break instead of SIGTERM on Windows).
export function exitSignals(platform: NodeJS.Platform): NodeJS.Signals[] {
  return platform === "win32" ? ["SIGINT", "SIGBREAK", "SIGHUP"] : ["SIGINT", "SIGTERM", "SIGHUP"]
}

// Each stop signal ends in exit(0), so the exit handlers run.
export function exitOnSignals(proc: ExitProcess, platform: NodeJS.Platform): void {
  for (const signal of exitSignals(platform)) proc.on(signal, () => proc.exit(0))
}

// On exit, runs every step; one that throws does not stop the rest.
export function runOnExit(proc: ExitProcess, steps: readonly (() => void)[]): void {
  proc.on("exit", () => runAll(steps))
}
