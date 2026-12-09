import { spawnSync } from "node:child_process"

// Synchronous, best-effort stop of a process tree Got6 started. Used when Got6 exits, where nothing can wait.
export interface TreeKillDeps {
  platform: NodeJS.Platform
  // Runs a command with an argument array, no shell, and waits for it.
  runSync: (command: string, args: readonly string[]) => void
  signal: (pid: number, signal: NodeJS.Signals) => void
}

export const realTreeKillDeps: TreeKillDeps = {
  platform: process.platform,
  runSync: (command, args) => {
    spawnSync(command, [...args], { shell: false, windowsHide: true, stdio: "ignore", timeout: 5000 })
  },
  signal: (pid, signal) => {
    process.kill(pid, signal)
  },
}

// Windows: taskkill /T /F ends the tree. Elsewhere the child leads its own group (spawned detached), so the group gets the signal; the pid alone if that fails. Never throws.
export function killTreeSync(pid: number | undefined, deps: TreeKillDeps = realTreeKillDeps): void {
  if (pid === undefined || !Number.isInteger(pid) || pid <= 0) return
  if (deps.platform === "win32") {
    try {
      deps.runSync("taskkill", ["/pid", String(pid), "/T", "/F"])
    } catch {
      // Best effort.
    }
    return
  }
  try {
    deps.signal(-pid, "SIGTERM")
  } catch {
    try {
      deps.signal(pid, "SIGTERM")
    } catch {
      // Already gone.
    }
  }
}

// Runs each step once, in order; one that throws does not stop the rest.
export function runAll(steps: readonly (() => void)[]): void {
  for (const step of steps) {
    try {
      step()
    } catch {
      // Best effort: shutdown never throws.
    }
  }
}
