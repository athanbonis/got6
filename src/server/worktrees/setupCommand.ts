import { execFile, spawn } from "node:child_process"

// Runs the owner's setup command for a new worktree. The one place Got6 uses a shell: the command is the owner's own text.

export const SETUP_TIMEOUT_MS = 10 * 60_000
// Only the end of the output is kept: it is what says why it failed.
export const MAX_SETUP_OUTPUT = 16 * 1024
const NOTE_LINES = 6
const NOTE_LINE_CHARS = 200

export interface SetupRun {
  // The exit code; null when it was stopped or could not start.
  code: number | null
  timedOut: boolean
  ms: number
  // The end of stdout and stderr together.
  tail: string
}

export type RunSetup = (command: string, cwd: string) => Promise<SetupRun>

// Keeps the last max characters of a growing text.
export function keepTail(current: string, chunk: string, max: number = MAX_SETUP_OUTPUT): string {
  const next = current + chunk
  return next.length > max ? next.slice(next.length - max) : next
}

export function lastLines(text: string, count: number = NOTE_LINES): string[] {
  return text
    .replace(/\u001b\[[0-9;?]*[A-Za-z]/g, "")
    .split(/\r?\n|\r/)
    .map((line) => line.trimEnd())
    .filter((line) => line.trim() !== "")
    .slice(-count)
    .map((line) => (line.length > NOTE_LINE_CHARS ? `${line.slice(0, NOTE_LINE_CHARS - 1)}…` : line))
}

export function seconds(ms: number): string {
  const total = Math.max(0, Math.round(ms / 1000))
  return total < 60 ? `${total}s` : `${Math.floor(total / 60)}m ${total % 60}s`
}

export const SETUP_STARTED_NOTE = "Setting up worktree…"

// The chat note when the setup ends; redact takes secrets out of the output first.
export function setupDoneNote(run: SetupRun, redact: (text: string) => string = (text) => text): string {
  if (run.code === 0 && !run.timedOut) return `Worktree set up in ${seconds(run.ms)}.`
  const why = run.timedOut ? `stopped after ${seconds(run.ms)}` : run.code === null ? "could not run" : `failed (exit ${run.code}) after ${seconds(run.ms)}`
  const tail = lastLines(redact(run.tail))
  return [`Worktree setup ${why}. The agent started anyway.`, ...(tail.length > 0 ? ["", ...tail] : [])].join("\n")
}

export const NO_WORKTREE_NOTE = "Worktree setup skipped: its folder did not appear. The agent started anyway."

function killTree(pid: number | undefined): void {
  if (pid === undefined) return
  if (process.platform === "win32") {
    execFile("taskkill", ["/pid", String(pid), "/T", "/F"], { windowsHide: true, timeout: 5000 }, () => undefined)
    return
  }
  try {
    process.kill(-pid, "SIGTERM")
  } catch {
    // Already gone.
  }
}

export function createSetupRunner(timeoutMs: number = SETUP_TIMEOUT_MS, now: () => number = Date.now): RunSetup {
  return (command, cwd) =>
    new Promise((resolve) => {
      const started = now()
      let tail = ""
      let timedOut = false
      let settled = false
      const finish = (code: number | null): void => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        resolve({ code, timedOut, ms: now() - started, tail })
      }
      let child: ReturnType<typeof spawn>
      try {
        child = spawn(command, { cwd, shell: true, windowsHide: true, detached: process.platform !== "win32", stdio: ["ignore", "pipe", "pipe"] })
      } catch (error) {
        tail = error instanceof Error ? error.message : String(error)
        resolve({ code: null, timedOut: false, ms: 0, tail })
        return
      }
      const timer = setTimeout(() => {
        timedOut = true
        killTree(child.pid)
      }, timeoutMs)
      const add = (chunk: Buffer): void => {
        tail = keepTail(tail, chunk.toString("utf8"))
      }
      child.stdout?.on("data", add)
      child.stderr?.on("data", add)
      child.on("error", (error) => {
        tail = keepTail(tail, error.message)
        finish(null)
      })
      child.on("close", (code) => finish(timedOut ? null : code))
    })
}
