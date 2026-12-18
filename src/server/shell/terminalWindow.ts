import { spawn } from "node:child_process"
import { randomBytes } from "node:crypto"
import { rm, writeFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"

// Opens a visible terminal window on this computer running one program with some environment, for the owner to use
// (multiple accounts' "Sign in"). Got6 never reads what happens in the window. Values never go into a command line
// on Windows or Linux: the environment is the child's own. macOS's Terminal does not inherit it, so a one-time
// script sets it, with every value single-quoted.

export interface WindowSpawnOptions {
  env: Record<string, string>
  cwd: string
  // Its own process group, so stopping Got6 does not end the window.
  detached: boolean
}

// Starts a program; resolves once it started, rejects when it could not (not installed).
export type WindowSpawner = (file: string, args: string[], options: WindowSpawnOptions) => Promise<void>

export interface TerminalDeps {
  platform: NodeJS.Platform
  // The environment the window starts with (Got6's own secrets already removed).
  env: Record<string, string>
  homedir: string
  spawn: WindowSpawner
  // For macOS's one-time script; mode 700.
  writeScript: (file: string, text: string) => Promise<void>
  // Removes that script when the window could not be opened (an opened one removes itself).
  removeScript?: (file: string) => Promise<void>
  tempDir: string
  newName?: () => string
}

export type TerminalResult = { ok: true } | { ok: false; error: "bad_command" | "no_terminal" | "failed" }

// A program name only: no path, no option, nothing a shell would read.
const PROGRAM = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/
const ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/

const single = (value: string): string => `'${value.replace(/'/g, "'\\''")}'`

// Linux: the first terminal that starts, each with its own "run this" flag.
export const LINUX_TERMINALS: readonly { file: string; args: (program: string) => string[] }[] = [
  { file: "x-terminal-emulator", args: (program) => ["-e", program] },
  { file: "gnome-terminal", args: (program) => ["--", program] },
  { file: "konsole", args: (program) => ["-e", program] },
  { file: "xfce4-terminal", args: (program) => ["-x", program] },
  { file: "xterm", args: (program) => ["-e", program] },
]

export async function openTerminalWindow(run: { command: string; env: Readonly<Record<string, string>> }, deps: TerminalDeps): Promise<TerminalResult> {
  if (!PROGRAM.test(run.command) || !Object.keys(run.env).every((name) => ENV_NAME.test(name))) return { ok: false, error: "bad_command" }
  const env = { ...deps.env, ...run.env }
  const cwd = deps.homedir
  try {
    if (deps.platform === "win32") {
      // cmd's start opens a new console window; the empty argument is its title. Full paths, so nothing is looked up in
      // a folder first. cmd is not hidden: a hidden parent could pass that on to the window.
      const root = deps.env.SystemRoot ?? deps.env.SYSTEMROOT ?? "C:\\Windows"
      const cmd = path.win32.join(root, "System32", "cmd.exe")
      const powershell = path.win32.join(root, "System32", "WindowsPowerShell", "v1.0", "powershell.exe")
      await deps.spawn(cmd, ["/d", "/c", "start", "", powershell, "-NoExit", "-Command", run.command], { env, cwd, detached: false })
      return { ok: true }
    }
    if (deps.platform === "darwin") {
      const file = path.posix.join(deps.tempDir, `got6-sign-in-${(deps.newName ?? (() => randomBytes(8).toString("hex")))()}.command`)
      const lines = ["#!/bin/sh", 'rm -f "$0"', `cd ${single(cwd)}`, ...Object.entries(run.env).map(([name, value]) => `export ${name}=${single(value)}`), `exec ${run.command}`]
      try {
        await deps.writeScript(file, `${lines.join("\n")}\n`)
        await deps.spawn("/usr/bin/open", ["-a", "Terminal", file], { env, cwd, detached: true })
      } catch (error) {
        await deps.removeScript?.(file).catch(() => undefined)
        throw error
      }
      return { ok: true }
    }
    if (deps.platform === "linux" || deps.platform === "freebsd" || deps.platform === "openbsd") {
      if (!(deps.env.DISPLAY ?? deps.env.WAYLAND_DISPLAY)) return { ok: false, error: "no_terminal" }
      for (const terminal of LINUX_TERMINALS) {
        try {
          await deps.spawn(terminal.file, terminal.args(run.command), { env, cwd, detached: true })
          return { ok: true }
        } catch {
          // Not installed: the next one.
        }
      }
      return { ok: false, error: "no_terminal" }
    }
    return { ok: false, error: "no_terminal" }
  } catch {
    return { ok: false, error: "failed" }
  }
}

export const realWindowSpawner: WindowSpawner = (file, args, options) =>
  new Promise((resolve, reject) => {
    const child = spawn(file, args, { env: options.env, cwd: options.cwd, detached: options.detached, stdio: "ignore", windowsHide: false, shell: false })
    child.once("error", reject)
    child.once("spawn", () => {
      child.unref()
      resolve()
    })
  })

export function realTerminalDeps(env: Record<string, string>): TerminalDeps {
  return { platform: process.platform, env, homedir: os.homedir(), spawn: realWindowSpawner, writeScript: (file, text) => writeFile(file, text, { mode: 0o700 }), removeScript: (file) => rm(file, { force: true }), tempDir: os.tmpdir() }
}
