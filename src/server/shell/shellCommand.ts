import { execFile, spawn } from "node:child_process"
import path from "node:path"
import { findProgram } from "./programPath.js"
import { killTreeSync } from "../processes/treeKill.js"

// "!command" in the message box: one non-interactive shell command, the owner's own text, run with an argument array.

export const MAX_SHELL_OUTPUT = 1024 * 1024
// After the shell exits, how long its output pipes may stay open (a background child holding them) before the run ends anyway.
const CLOSE_GRACE_MS = 1000
const KILL_GRACE_MS = 3000
// Secrets shorter than this are not Got6's tokens.
const MIN_SECRET = 16

export interface ShellLaunch {
  file: string
  args: (command: string) => string[]
}

// A leading "-" could be read as an option by the shell.
const safe = (command: string): string => (command.startsWith("-") ? ` ${command}` : command)

// Windows: pwsh, else Windows PowerShell. Elsewhere: the owner's $SHELL when absolute, else /bin/sh.
export function shellLaunch(platform: NodeJS.Platform, env: NodeJS.ProcessEnv, find: (name: string) => string | null): ShellLaunch {
  if (platform === "win32") {
    // Never a bare name as the fallback: Windows would look in the run's folder first.
    const systemRoot = env.SystemRoot ?? env.SYSTEMROOT ?? "C:\\Windows"
    const file = find("pwsh") ?? find("powershell") ?? `${systemRoot}\\System32\\WindowsPowerShell\\v1.0\\powershell.exe`
    return { file, args: (command) => ["-NoProfile", "-NonInteractive", "-Command", safe(command)] }
  }
  const shell = env.SHELL
  return { file: shell !== undefined && path.isAbsolute(shell) ? shell : "/bin/sh", args: (command) => ["-c", safe(command)] }
}

export function realShellLaunch(): ShellLaunch {
  return shellLaunch(process.platform, process.env, (name) => {
    const found = findProgram(name, process.env, process.platform)
    return found.ok && found.launch.prefix.length === 0 ? found.launch.file : null
  })
}

// The owner's environment, minus any value holding one of Got6's secrets.
export function shellEnv(env: NodeJS.ProcessEnv, secrets: readonly string[]): Record<string, string> {
  const long = secrets.filter((secret) => secret.length >= MIN_SECRET)
  const out: Record<string, string> = {}
  for (const [name, value] of Object.entries(env)) {
    if (value !== undefined && !long.some((secret) => value.includes(secret))) out[name] = value
  }
  return out
}

export interface OutputKeeper {
  add(chunk: string): void
  // The last max characters.
  text(): string
  // How many characters were dropped before them.
  cut(): number
}

// Trims only once the text is well over max, so many small chunks stay cheap.
export function createOutputKeeper(max: number = MAX_SHELL_OUTPUT): OutputKeeper {
  let text = ""
  let dropped = 0
  const trim = (): void => {
    if (text.length <= max) return
    dropped += text.length - max
    text = text.slice(text.length - max)
  }
  return {
    add(chunk) {
      text += chunk
      if (text.length > max * 2) trim()
    },
    text() {
      trim()
      return text
    },
    cut() {
      trim()
      return dropped
    },
  }
}

export interface ShellProcess {
  onOutput(listener: (chunk: string) => void): void
  // Called once: the exit code, or why it could not run.
  onExit(listener: (code: number | null, error: string | null) => void): void
  // Ends the process and everything it started; best effort.
  kill(): void
  // The same, synchronously, for when Got6 exits.
  killNow(): void
}

export type SpawnShell = (launch: ShellLaunch, command: string, cwd: string, env: NodeJS.ProcessEnv) => ShellProcess

// No shell layering: the shell gets the command as one argument. stdin is closed; stdout and stderr arrive as they come.
export const spawnShell: SpawnShell = (launch, command, cwd, env) => {
  const windows = process.platform === "win32"
  const outputListeners: ((chunk: string) => void)[] = []
  const exitListeners: ((code: number | null, error: string | null) => void)[] = []
  let done = false
  let exitCode: number | null = null
  let graceTimer: NodeJS.Timeout | undefined
  const finish = (code: number | null, error: string | null): void => {
    if (done) return
    done = true
    clearTimeout(graceTimer)
    for (const listener of exitListeners) listener(code, error)
  }
  const child = spawn(launch.file, launch.args(command), { cwd, env, shell: false, windowsHide: true, detached: !windows, stdio: ["ignore", "pipe", "pipe"] })
  const emit = (chunk: string): void => {
    if (done) return
    for (const listener of outputListeners) listener(chunk)
  }
  child.stdout.setEncoding("utf8")
  child.stderr.setEncoding("utf8")
  child.stdout.on("data", emit)
  child.stderr.on("data", emit)
  child.on("error", (error: NodeJS.ErrnoException) => finish(null, error.code ?? error.message))
  child.on("exit", (code) => {
    exitCode = code
    graceTimer = setTimeout(() => {
      child.stdout.destroy()
      child.stderr.destroy()
      finish(exitCode, null)
    }, CLOSE_GRACE_MS)
  })
  child.on("close", (code) => finish(code ?? exitCode, null))

  const signalGroup = (pid: number, signal: NodeJS.Signals): void => {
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
  return {
    onOutput(listener) {
      outputListeners.push(listener)
    },
    onExit(listener) {
      exitListeners.push(listener)
    },
    kill() {
      const pid = child.pid
      if (done || pid === undefined) return
      if (windows) {
        execFile("taskkill", ["/pid", String(pid), "/T", "/F"], { windowsHide: true, timeout: 5000 }, () => undefined)
        return
      }
      signalGroup(pid, "SIGTERM")
      setTimeout(() => {
        if (!done) signalGroup(pid, "SIGKILL")
      }, KILL_GRACE_MS).unref()
    },
    killNow() {
      if (!done) killTreeSync(child.pid)
    },
  }
}
