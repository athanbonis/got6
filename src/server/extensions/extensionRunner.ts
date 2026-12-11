import { execFile, spawn } from "node:child_process"
import { realpathSync } from "node:fs"
import path from "node:path"
import type { PanelError } from "../../shared/extensions.js"
import { findProgram, isRunnableFile, type Launch } from "../shell/programPath.js"

// Extensions (beta): runs one extension command out of process. Argument arrays, never a shell;
// one JSON object in on stdin, one out on stdout; time and size capped.

export const MAX_OUTPUT_BYTES = 1024 * 1024

export interface ResolveDeps {
  env: NodeJS.ProcessEnv
  platform: NodeJS.Platform
  // Got6's own Node, for "node" and for .js files.
  execPath: string
}

export type Resolved = { ok: true; launch: Launch; args: string[] } | { ok: false; message: string }

const SCRIPT = /\.(c|m)?js$/i

// The first argument of a command: `node` (Got6's own Node), a file inside the extension folder, or a program on PATH.
export function resolveCommand(argv: readonly string[], folder: string, deps: ResolveDeps): Resolved {
  const [first, ...args] = argv
  if (first === undefined) return { ok: false, message: "The command is empty." }
  if (/\.(cmd|bat)$/i.test(first)) return { ok: false, message: `${first}: Windows .cmd and .bat files are not run.` }
  if (first === "node") return { ok: true, launch: { file: deps.execPath, prefix: [] }, args }
  if (first.includes("/") || first.includes("\\")) {
    let file: string
    try {
      file = realpathSync.native(path.resolve(folder, first))
    } catch {
      return { ok: false, message: `${first} is missing.` }
    }
    const inside = path.relative(folder, file)
    if (inside === "" || inside.startsWith("..") || path.isAbsolute(inside)) return { ok: false, message: `${first} is outside the extension folder.` }
    if (SCRIPT.test(file)) return { ok: true, launch: { file: deps.execPath, prefix: [file] }, args }
    if (deps.platform === "win32" && !/\.exe$/i.test(file)) return { ok: false, message: `${first}: only .exe and .js files run on Windows.` }
    if (!isRunnableFile(file, deps.platform)) return { ok: false, message: `${first} is not a program.` }
    return { ok: true, launch: { file, prefix: [] }, args }
  }
  const found = findProgram(first, deps.env, deps.platform, deps.execPath)
  if (!found.ok) return { ok: false, message: found.reason === "refused" ? `${first} is a Windows .cmd or .bat that Got6 will not run.` : `${first} is not on PATH.` }
  return { ok: true, launch: found.launch, args }
}

export type CommandResult = { ok: true; value: unknown } | { ok: false; error: PanelError; message: string }

export interface RunOptions {
  cwd: string
  input: unknown
  timeoutMs: number
  env: NodeJS.ProcessEnv
  maxBytes?: number
  platform?: NodeJS.Platform
  // Aborting stops the command (the extension was turned off or removed).
  signal?: AbortSignal
  // After a stop the answer waits for the process to go; this is only the last resort for one that will not. Tests set it.
  stopGraceMs?: number
  // How a stop ends the process; tests replace it.
  kill?: (pid: number | undefined) => void
}

const failed = (message: string): CommandResult => ({ ok: false, error: "failed", message })

// The answer is the JSON on stdout; an { error } answer is passed on whatever the exit code.
export function commandResult(code: number | null, stdout: string): CommandResult {
  let value: unknown
  try {
    value = JSON.parse(stdout)
  } catch {
    return failed(code !== 0 ? `It stopped with code ${code ?? "?"}.` : "It did not answer JSON.")
  }
  if (typeof value === "object" && value !== null && "error" in value) return { ok: true, value }
  if (code !== 0) return failed(`It stopped with code ${code ?? "?"}.`)
  return { ok: true, value }
}

type Exec = (file: string, args: string[], options: { windowsHide: boolean; timeout: number }, done: (error: Error | null) => void) => void
const execTaskkill: Exec = (file, args, options, done) => void execFile(file, args, options, (error) => done(error))

// Stops the process and what it started, without blocking the server: taskkill /T on Windows, the process group elsewhere.
// On Windows a taskkill that fails or is cut off (it can be slow under load) falls back to ending the process itself.
export function killTree(pid: number | undefined, platform: NodeJS.Platform, fallback: () => void = () => undefined, exec: Exec = execTaskkill): void {
  if (pid === undefined) return
  if (platform === "win32") {
    exec("taskkill", ["/pid", String(pid), "/T", "/F"], { windowsHide: true, timeout: 30_000 }, (error) => {
      if (error !== null) fallback()
    })
    return
  }
  try {
    process.kill(-pid, "SIGTERM")
  } catch {
    try {
      process.kill(pid, "SIGTERM")
    } catch {
      // Already gone.
    }
  }
}

const STOPPED = "Stopped."
const STOP_GRACE_MS = 30_000

export function runCommand(launch: Launch, args: readonly string[], options: RunOptions): Promise<CommandResult> {
  const platform = options.platform ?? process.platform
  const maxBytes = options.maxBytes ?? MAX_OUTPUT_BYTES
  return new Promise((resolve) => {
    if (options.signal?.aborted) return resolve(failed(STOPPED))
    let child: ReturnType<typeof spawn>
    try {
      // Elsewhere the child leads its own group, so a stop ends what it started too.
      child = spawn(launch.file, [...launch.prefix, ...args], { cwd: options.cwd, env: options.env, shell: false, windowsHide: true, detached: platform !== "win32", stdio: ["pipe", "pipe", "pipe"] })
    } catch (error) {
      resolve(failed(`It could not start: ${error instanceof Error ? error.message : String(error)}`))
      return
    }
    const chunks: Buffer[] = []
    let size = 0
    let done = false
    // Set once a stop began; the answer then waits for the process to go (the grace is a last resort), so one run is over before the next.
    let stopped: CommandResult | null = null
    let grace: NodeJS.Timeout | undefined
    const onAbort = (): void => stop(failed(STOPPED))
    const finish = (result: CommandResult): void => {
      if (done) return
      done = true
      clearTimeout(timer)
      clearTimeout(grace)
      options.signal?.removeEventListener("abort", onAbort)
      resolve(stopped ?? result)
    }
    // Once only: later output and events are ignored.
    function stop(result: CommandResult): void {
      if (done || stopped !== null) return
      stopped = result
      clearTimeout(timer)
      if (options.kill) options.kill(child.pid)
      else killTree(child.pid, platform, () => child.kill())
      child.stdout?.destroy()
      child.stderr?.destroy()
      grace = setTimeout(() => finish(result), options.stopGraceMs ?? STOP_GRACE_MS)
    }
    const timer = setTimeout(() => stop(failed(`It took longer than ${Math.ceil(options.timeoutMs / 1000)} s.`)), options.timeoutMs)
    options.signal?.addEventListener("abort", onAbort)
    child.stdout?.on("data", (chunk: Buffer) => {
      if (done || stopped !== null) return
      size += chunk.length
      if (size > maxBytes) return stop(failed("It answered more than 1 MB."))
      chunks.push(chunk)
    })
    // Read and dropped, so a chatty command never blocks on a full pipe.
    child.stderr?.on("data", () => undefined)
    child.on("error", (error) => finish(failed(`It could not start: ${error.message}`)))
    child.on("close", (code) => finish(commandResult(code, Buffer.concat(chunks).toString("utf8"))))
    // A command that never reads stdin closes it early; that is fine.
    child.stdin?.on("error", () => undefined)
    child.stdin?.end(JSON.stringify(options.input))
  })
}
