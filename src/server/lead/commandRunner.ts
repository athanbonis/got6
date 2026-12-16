import { execFile, spawn } from "node:child_process"
import { killTreeSync } from "../processes/treeKill.js"

// One process for run_command: no shell, stdin closed, a time limit and an output limit, and its whole process tree ended
// on a timeout, a stop or when Got6 exits.

export type CommandEnd = "exit" | "timeout" | "stopped" | "failed"

export interface CommandResult {
  end: CommandEnd
  code: number | null
  // The first maxChars characters of stdout and stderr together, in the order they came.
  output: string
  // How many characters came after those.
  cut: number
  // Why it could not run (a system error code), for "failed".
  error: string | null
}

export interface CommandSpec {
  file: string
  // The name the program sees for itself (argv[0]); the file when left out. Windows has no such thing.
  argv0?: string
  args: readonly string[]
  cwd: string
  env: Record<string, string>
  timeoutMs: number
  maxChars: number
  // Aborts the run: the tree ends and the result is "stopped".
  signal: AbortSignal
}

export interface CommandRunner {
  run(spec: CommandSpec): Promise<CommandResult>
  // Ends every running tree now; for when Got6 exits.
  killAll(): void
  running(): number
}

// After a polite end signal, how long before the tree is ended for good.
const KILL_GRACE_MS = 2000
// After the process exits, how long its pipes may stay open (a child holding them) before the run ends anyway.
const CLOSE_GRACE_MS = 1000
// When Got6 exits: how long a running tree has to end by itself.
const EXIT_GRACE_MS = 300

export function createCommandRunner(): CommandRunner {
  const windows = process.platform === "win32"
  const live = new Map<() => void, () => void>()

  return {
    run(spec) {
      return new Promise((resolve) => {
        if (spec.signal.aborted) return resolve({ end: "stopped", code: null, output: "", cut: 0, error: null })
        const child = spawn(spec.file, [...spec.args], { ...(spec.argv0 === undefined || windows ? {} : { argv0: spec.argv0 }), cwd: spec.cwd, env: spec.env, shell: false, windowsHide: true, detached: !windows, stdio: ["ignore", "pipe", "pipe"] })
        let output = ""
        let cut = 0
        let end: CommandEnd | null = null
        let settled = false
        let exitCode: number | null = null
        let exited = false
        const timers: NodeJS.Timeout[] = []

        const killNow = (): void => killTreeSync(child.pid)
        const killForGood = (): void => {
          if (!windows) signalGroup("SIGKILL")
        }
        const signalGroup = (signal: NodeJS.Signals): void => {
          const pid = child.pid
          if (pid === undefined) return
          try {
            process.kill(-pid, signal)
          } catch {
            try {
              child.kill(signal)
            } catch {
              // Already gone.
            }
          }
        }
        // Ends the whole tree: Windows by taskkill, elsewhere the process group, politely and then for good (also after the
        // main process is gone, for a child that stayed).
        const endTree = (): void => {
          const pid = child.pid
          if (pid === undefined) return
          if (windows) {
            execFile("taskkill", ["/pid", String(pid), "/T", "/F"], { windowsHide: true, timeout: 5000 }, () => undefined)
            return
          }
          signalGroup("SIGTERM")
          timers.push(setTimeout(() => signalGroup("SIGKILL"), KILL_GRACE_MS))
        }
        const finish = (code: number | null, error: string | null): void => {
          if (settled) return
          settled = true
          for (const timer of timers) clearTimeout(timer)
          live.delete(killNow)
          spec.signal.removeEventListener("abort", onAbort)
          // Pipes that stayed open mean something still runs in its tree.
          if (!child.stdout.destroyed || !child.stderr.destroyed) {
            child.stdout.destroy()
            child.stderr.destroy()
            if (end === null && exited) endTree()
          }
          if (end !== null && !windows) signalGroup("SIGKILL")
          resolve({ end: error !== null && end === null ? "failed" : (end ?? "exit"), code: end === null ? code : null, output, cut, error })
        }
        const stop = (why: "timeout" | "stopped"): void => {
          if (settled || end !== null) return
          end = why
          endTree()
          // Settles once the tree is gone, or after the grace anyway.
          timers.push(setTimeout(() => finish(null, null), KILL_GRACE_MS + 500))
        }
        function onAbort(): void {
          stop("stopped")
        }

        const keep = (chunk: string): void => {
          if (settled) return
          const room = spec.maxChars - output.length
          if (room > 0) output += chunk.slice(0, room)
          cut += Math.max(0, chunk.length - Math.max(room, 0))
        }
        child.stdout.setEncoding("utf8")
        child.stderr.setEncoding("utf8")
        child.stdout.on("data", keep)
        child.stderr.on("data", keep)
        child.on("error", (error: NodeJS.ErrnoException) => finish(null, error.code ?? error.message))
        child.on("exit", (code) => {
          exited = true
          exitCode = code
          timers.push(setTimeout(() => finish(exitCode, null), CLOSE_GRACE_MS))
        })
        child.on("close", (code) => finish(code ?? exitCode, null))
        spec.signal.addEventListener("abort", onAbort, { once: true })
        timers.push(setTimeout(() => stop("timeout"), spec.timeoutMs))
        live.set(killNow, killForGood)
      })
    },
    killAll() {
      if (live.size === 0) return
      const all = [...live]
      for (const [kill] of all) kill()
      // Nothing can wait while Got6 exits, so this blocks for a moment, then ends what ignored the polite signal.
      if (!windows) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, EXIT_GRACE_MS)
      for (const [, forGood] of all) forGood()
    },
    running: () => live.size,
  }
}
