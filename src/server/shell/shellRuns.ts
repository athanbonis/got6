import { randomBytes } from "node:crypto"
import { appendFile, mkdir, readFile, rm, writeFile } from "node:fs/promises"
import path from "node:path"
import { isRecord } from "../../shared/guards.js"
import type { ShellEnd, ShellRun } from "../../shared/shellRun.js"
import { readOptional, writeAtomically } from "../core/folders.js"
import { createOutputKeeper, MAX_SHELL_OUTPUT, type OutputKeeper, type ShellLaunch, type ShellProcess, type SpawnShell } from "./shellCommand.js"
import { runAll } from "../processes/treeKill.js"

// The "!command" runs of every space: the log (<data>/shell/runs.jsonl: command, folder, exit code, time) and each run's kept output (<id>.out).

export const SHELL_FOLDER = "shell"
const LOG_FILE = "runs.jsonl"
export const SHELL_TIMEOUT_MS = 5 * 60_000
export const MAX_RUNNING_PER_SPACE = 3
// Shown in the chat without asking for the full output.
export const SHELL_TAIL_CHARS = 8 * 1024
// Older runs are dropped, with their output, when the log is read.
export const MAX_SHELL_RUNS = 300
const SAFE_ID = /^[A-Za-z0-9]{8,64}$/

export interface ShellRunsDeps {
  // Got6's data folder.
  dir: string
  spawn: SpawnShell
  launch: () => ShellLaunch
  env: () => NodeJS.ProcessEnv
  // Takes Got6's own secrets out of the output.
  redact: (text: string) => string
  now?: () => number
  newId?: () => string
  timeoutMs?: number
  maxPerSpace?: number
  maxOutput?: number
  tailChars?: number
  maxRuns?: number
}

export interface ShellStart {
  workspaceId: string
  paneId: string | null
  agentName: string | null
  command: string
  folder: string
}

export type ShellStartResult = { ok: true; run: ShellRun } | { ok: false; error: "too_many" | "log_failed" }

export interface ShellRuns {
  start(request: ShellStart): Promise<ShellStartResult>
  // False when it is not running.
  stop(id: string): boolean
  // Oldest first.
  list(workspaceId: string): ShellRun[]
  get(id: string): ShellRun | null
  // All kept output; null when unknown.
  output(id: string): Promise<string | null>
  markSent(id: string, paneId: string): Promise<void>
  // Ends every running process now; for when Got6 exits.
  killAll(): void
  // Resolves once every write so far is on disk.
  idle(): Promise<void>
}

type StartLine = { t: "start"; id: string; workspaceId: string; paneId: string | null; agentName: string | null; command: string; folder: string; at: string }
type EndLine = { t: "end"; id: string; end: ShellEnd; code: number | null; ms: number; chars: number; cut: number; tail: string }
type SentLine = { t: "sent"; id: string; paneId: string }
type LogLine = StartLine | EndLine | SentLine

interface Live {
  process: ShellProcess
  keeper: OutputKeeper
  started: number
  // Set by a stop or the timeout, before the process ends.
  reason: "stopped" | "timeout" | null
  timer: NodeJS.Timeout | undefined
}

const NO_PROCESS: ShellProcess = { onOutput: () => undefined, onExit: () => undefined, kill: () => undefined, killNow: () => undefined }

const nullableString = (value: unknown): value is string | null => value === null || typeof value === "string"
const nullableNumber = (value: unknown): value is number | null => value === null || (typeof value === "number" && Number.isFinite(value))
const isEnd = (value: unknown): value is ShellEnd => value === "exit" || value === "stopped" || value === "timeout" || value === "failed" || value === "lost"

function parseLine(raw: string): LogLine | null {
  let value: unknown
  try {
    value = JSON.parse(raw)
  } catch {
    return null
  }
  if (!isRecord(value) || typeof value.id !== "string" || !SAFE_ID.test(value.id)) return null
  const { id } = value
  if (value.t === "start") {
    const { workspaceId, paneId, agentName, command, folder, at } = value
    if (typeof workspaceId === "string" && nullableString(paneId) && nullableString(agentName) && typeof command === "string" && typeof folder === "string" && typeof at === "string") return { t: "start", id, workspaceId, paneId, agentName, command, folder, at }
  }
  if (value.t === "end") {
    const { end, code, ms, chars, cut, tail } = value
    if (isEnd(end) && nullableNumber(code) && typeof ms === "number" && typeof chars === "number" && typeof cut === "number" && typeof tail === "string") return { t: "end", id, end, code, ms, chars, cut, tail }
  }
  if (value.t === "sent" && typeof value.paneId === "string") return { t: "sent", id, paneId: value.paneId }
  return null
}

function fromLines(lines: readonly LogLine[]): ShellRun[] {
  const byId = new Map<string, ShellRun>()
  for (const line of lines) {
    const run = byId.get(line.id)
    if (line.t === "start") {
      if (run === undefined) byId.set(line.id, { id: line.id, workspaceId: line.workspaceId, paneId: line.paneId, agentName: line.agentName, command: line.command, folder: line.folder, at: line.at, running: false, end: "lost", code: null, ms: null, tail: "", chars: 0, cut: 0, sentTo: [] })
    } else if (run === undefined) {
      continue
    } else if (line.t === "end") {
      Object.assign(run, { end: line.end, code: line.code, ms: line.ms, chars: line.chars, cut: line.cut, tail: line.tail })
    } else if (!run.sentTo.includes(line.paneId)) {
      run.sentTo.push(line.paneId)
    }
  }
  return [...byId.values()]
}

function linesOf(run: ShellRun): LogLine[] {
  const start: LogLine = { t: "start", id: run.id, workspaceId: run.workspaceId, paneId: run.paneId, agentName: run.agentName, command: run.command, folder: run.folder, at: run.at }
  const end: LogLine[] = run.end === null || run.end === "lost" ? [] : [{ t: "end", id: run.id, end: run.end, code: run.code, ms: run.ms ?? 0, chars: run.chars, cut: run.cut, tail: run.tail }]
  return [start, ...end, ...run.sentTo.map((paneId): LogLine => ({ t: "sent", id: run.id, paneId }))]
}

export async function openShellRuns(deps: ShellRunsDeps): Promise<ShellRuns> {
  const folder = path.join(deps.dir, SHELL_FOLDER)
  const logFile = path.join(folder, LOG_FILE)
  const now = deps.now ?? Date.now
  const newId = deps.newId ?? (() => randomBytes(12).toString("hex"))
  const timeoutMs = deps.timeoutMs ?? SHELL_TIMEOUT_MS
  const maxPerSpace = deps.maxPerSpace ?? MAX_RUNNING_PER_SPACE
  const maxOutput = deps.maxOutput ?? MAX_SHELL_OUTPUT
  const tailChars = deps.tailChars ?? SHELL_TAIL_CHARS
  const maxRuns = deps.maxRuns ?? MAX_SHELL_RUNS
  const outFile = (id: string): string => path.join(folder, `${id}.out`)

  await mkdir(folder, { recursive: true, mode: 0o700 })
  const lines = (await readOptional(logFile) ?? "").split(/\r?\n/).flatMap((raw) => {
    const line = raw.trim() === "" ? null : parseLine(raw)
    return line === null ? [] : [line]
  })
  let runs = fromLines(lines)
  if (runs.length > maxRuns) {
    const dropped = runs.slice(0, runs.length - maxRuns)
    runs = runs.slice(runs.length - maxRuns)
    await writeAtomically(logFile, runs.flatMap(linesOf).map((line) => `${JSON.stringify(line)}\n`).join(""))
    await Promise.all(dropped.map((run) => rm(outFile(run.id), { force: true }).catch(() => undefined)))
  }
  const byId = new Map(runs.map((run) => [run.id, run]))
  const live = new Map<string, Live>()

  let queue: Promise<unknown> = Promise.resolve()
  const enqueue = (work: () => Promise<void>): Promise<void> => {
    const next = queue.then(work)
    queue = next.catch(() => undefined)
    return next
  }
  const append = (line: LogLine): Promise<void> => enqueue(() => appendFile(logFile, `${JSON.stringify(line)}\n`, { encoding: "utf8", mode: 0o600 }))

  const view = (run: ShellRun): ShellRun => {
    const running = live.get(run.id)
    if (running === undefined) return { ...run, sentTo: [...run.sentTo] }
    const text = deps.redact(running.keeper.text())
    return { ...run, sentTo: [...run.sentTo], tail: text.slice(-tailChars), chars: text.length, cut: running.keeper.cut() }
  }

  const finish = (run: ShellRun, code: number | null, error: string | null): void => {
    const running = live.get(run.id)
    if (running === undefined) return
    live.delete(run.id)
    clearTimeout(running.timer)
    if (error !== null) running.keeper.add(`${running.keeper.text() === "" ? "" : "\n"}Could not start: ${error}`)
    const text = deps.redact(running.keeper.text())
    const end: ShellEnd = running.reason ?? (error !== null ? "failed" : "exit")
    Object.assign(run, { running: false, end, code: end === "exit" ? code : null, ms: now() - running.started, tail: text.slice(-tailChars), chars: text.length, cut: running.keeper.cut() })
    void enqueue(() => writeFile(outFile(run.id), text, { encoding: "utf8", mode: 0o600 })).catch(() => undefined)
    void append({ t: "end", id: run.id, end, code: run.code, ms: run.ms ?? 0, chars: run.chars, cut: run.cut, tail: run.tail }).catch(() => undefined)
  }

  const runningIn = (workspaceId: string): number => [...live.keys()].filter((id) => byId.get(id)?.workspaceId === workspaceId).length
  // Claimed before the log write, so two starts at once cannot both take the last place.
  const claimed = new Map<string, number>()

  return {
    async start(request) {
      const taken = runningIn(request.workspaceId) + (claimed.get(request.workspaceId) ?? 0)
      if (taken >= maxPerSpace) return { ok: false, error: "too_many" }
      claimed.set(request.workspaceId, (claimed.get(request.workspaceId) ?? 0) + 1)
      const release = (): void => {
        const left = (claimed.get(request.workspaceId) ?? 1) - 1
        if (left > 0) claimed.set(request.workspaceId, left)
        else claimed.delete(request.workspaceId)
      }
      const run: ShellRun = { id: newId(), ...request, at: new Date(now()).toISOString(), running: true, end: null, code: null, ms: null, tail: "", chars: 0, cut: 0, sentTo: [] }
      try {
        await append({ t: "start", id: run.id, workspaceId: run.workspaceId, paneId: run.paneId, agentName: run.agentName, command: run.command, folder: run.folder, at: run.at })
      } catch {
        release()
        return { ok: false, error: "log_failed" }
      }
      release()
      byId.set(run.id, run)
      const keeper = createOutputKeeper(maxOutput)
      let child: ShellProcess
      try {
        child = deps.spawn(deps.launch(), run.command, run.folder, deps.env())
      } catch (error) {
        live.set(run.id, { process: NO_PROCESS, keeper, started: now(), reason: null, timer: undefined })
        finish(run, null, error instanceof Error ? error.message : String(error))
        return { ok: true, run: view(run) }
      }
      const timer = setTimeout(() => {
        const running = live.get(run.id)
        if (running === undefined) return
        running.reason = "timeout"
        running.process.kill()
      }, timeoutMs)
      live.set(run.id, { process: child, keeper, started: now(), reason: null, timer })
      child.onOutput((chunk) => keeper.add(chunk))
      child.onExit((code, error) => finish(run, code, error))
      return { ok: true, run: view(run) }
    },
    stop(id) {
      const running = live.get(id)
      if (running === undefined || running.reason !== null) return false
      running.reason = "stopped"
      running.process.kill()
      return true
    },
    list(workspaceId) {
      return [...byId.values()].filter((run) => run.workspaceId === workspaceId).map(view)
    },
    get(id) {
      const run = byId.get(id)
      return run === undefined ? null : view(run)
    },
    async output(id) {
      const run = SAFE_ID.test(id) ? byId.get(id) : undefined
      if (run === undefined) return null
      const running = live.get(id)
      if (running !== undefined) return deps.redact(running.keeper.text())
      await queue
      try {
        return deps.redact(await readFile(outFile(id), "utf8"))
      } catch {
        return run.end === "lost" ? "" : null
      }
    },
    async markSent(id, paneId) {
      const run = byId.get(id)
      if (run === undefined || run.sentTo.includes(paneId)) return
      run.sentTo.push(paneId)
      await append({ t: "sent", id, paneId })
    },
    // On exit: every run is ended; one that throws does not stop the rest.
    killAll() {
      runAll(
        [...live.values()].map((running) => () => {
          clearTimeout(running.timer)
          running.process.killNow()
        }),
      )
    },
    async idle() {
      for (let seen = queue; ; seen = queue) {
        await seen
        if (seen === queue) return
      }
    },
  }
}
