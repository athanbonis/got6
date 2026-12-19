import { execFile, spawn } from "node:child_process"
import { shellEnv } from "../shell/shellCommand.js"
import { killTreeSync } from "../processes/treeKill.js"
import { createScopeWrap, type Wrap } from "./agentScope.js"
import { spawnSync } from "node:child_process"
import { existsSync, readFileSync } from "node:fs"
import path from "node:path"

// A child process Got6 started and owns. Tests pass a fake.
export interface OwnedProcess {
  // The operating system's process id; absent in fakes and when it did not start.
  readonly pid?: number
  // Writes once; false when the input is already closed, so nothing was written.
  write(text: string): boolean
  closeInput(): void
  // Ends the process and everything it started.
  kill(): Promise<void>
  // The same, synchronously and best effort, for when Got6 exits.
  killNow(): void
  onOutput(listener: (chunk: string) => void): void
  // stderr, for an agent whose adapter reads it; absent in fakes that have none.
  onErrorOutput?(listener: (chunk: string) => void): void
  // Called once: the exit code, or why it could not run.
  onExit(listener: (code: number | null, error: string | null) => void): void
  // Called once it has ended and all its output was read, which can be after onExit; absent in fakes that have none.
  onClose?(listener: () => void): void
}

// env: variables added to the inherited environment. late: added after secrets are removed (an API provider's key for
// that one run only).
export type SpawnProcess = (command: string, args: readonly string[], cwd: string, env?: Readonly<Record<string, string>>, late?: Readonly<Record<string, string>>) => OwnedProcess

// The inherited environment plus env, without any variable that holds one of Got6's own secrets; then late.
export function runEnv(parent: NodeJS.ProcessEnv, added: Readonly<Record<string, string>>, secrets: readonly string[], late: Readonly<Record<string, string>> = {}): Record<string, string> {
  return { ...shellEnv({ ...parent, ...added }, secrets), ...late }
}

// secrets: keys an agent's process must never inherit (Got6's own, and API provider keys).
// wrap: optionally runs the command through another (see agentScope.ts); the process is still the one it started.
export function ownedSpawn(secrets: () => readonly string[], wrap?: Wrap): SpawnProcess {
  return (command, args, cwd, env = {}, late = {}) => {
    const run = wrap === undefined ? { command, args } : wrap(command, args)
    return startOwned(run.command, run.args, cwd, runEnv(process.env, env, secrets(), late))
  }
}

// The real machine for agentScope.ts: this process's cgroup, PATH, and one probe run.
export function realScopeWrap(log: (message: string) => void): Wrap {
  return createScopeWrap({
    platform: process.platform,
    env: process.env,
    cgroup: ((): string | null => {
      try {
        return readFileSync("/proc/self/cgroup", "utf8")
      } catch {
        return null
      }
    })(),
    hasSystemdRun: (process.env.PATH ?? "").split(path.delimiter).some((dir) => dir !== "" && existsSync(path.join(dir, "systemd-run"))),
    probe: (command, args) => {
      try {
        return spawnSync(command, [...args], { shell: false, stdio: "ignore", timeout: 10000 }).status === 0
      } catch {
        return false
      }
    },
    log,
    pid: process.pid,
  })
}

// No shell: the command and each argument go to the process as given. The environment is inherited, plus env.
export const spawnOwnedProcess: SpawnProcess = ownedSpawn(() => [])

// The same with the whole environment given.
export function startOwned(command: string, args: readonly string[], cwd: string, env: Record<string, string>): OwnedProcess {
  const windows = process.platform === "win32"
  const child = spawn(command, [...args], { cwd, env, shell: false, windowsHide: true, detached: !windows, stdio: ["pipe", "pipe", "pipe"] })
  let inputOpen = true
  let exited = false
  const exitListeners: ((code: number | null, error: string | null) => void)[] = []
  const finish = (code: number | null, error: string | null): void => {
    if (exited) return
    exited = true
    inputOpen = false
    for (const listener of exitListeners) listener(code, error)
  }
  child.on("error", (error: NodeJS.ErrnoException) => finish(null, error.code ?? "error"))
  child.on("exit", (code) => finish(code, null))
  child.stdin.on("error", () => {
    inputOpen = false
  })
  child.stdout.setEncoding("utf8")
  // Drained so a chatty process never stalls; only an adapter that reads it listens.
  child.stderr.setEncoding("utf8")
  child.stderr.resume()

  return {
    pid: child.pid,
    write(text) {
      if (!inputOpen || child.stdin.destroyed || child.stdin.writableEnded) return false
      child.stdin.write(text)
      return true
    },
    closeInput() {
      inputOpen = false
      if (!child.stdin.writableEnded) child.stdin.end()
    },
    kill() {
      const pid = child.pid
      if (exited || pid === undefined) return Promise.resolve()
      if (!windows) {
        try {
          process.kill(-pid, "SIGTERM")
        } catch {
          child.kill("SIGTERM")
        }
        return Promise.resolve()
      }
      return new Promise((resolve) => {
        execFile("taskkill", ["/pid", String(pid), "/T", "/F"], { windowsHide: true, timeout: 5000 }, () => resolve())
      })
    },
    killNow() {
      if (exited) return
      killTreeSync(child.pid)
    },
    onOutput(listener) {
      child.stdout.on("data", (chunk: string) => listener(chunk))
    },
    onErrorOutput(listener) {
      child.stderr.on("data", (chunk: string) => listener(chunk))
    },
    onExit(listener) {
      exitListeners.push(listener)
    },
    onClose(listener) {
      child.once("close", () => listener())
    },
  }
}
