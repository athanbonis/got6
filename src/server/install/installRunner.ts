import { INSTALL_TOOLS, IDLE_INSTALL, isInstallTool, type InstallPlanView, type InstallState, type InstallTool, type InstallView } from "../../shared/install.js"
import { createOutputKeeper, type ShellLaunch, type ShellProcess, type SpawnShell } from "../shell/shellCommand.js"
import { planView } from "./installPlan.js"
import { installReason, plainOutput } from "./installReason.js"
import type { InstallRow, InstallSpec } from "../shell/installTypes.js"

// Runs one vendor installer at a time: a click starts it, one fixed command per tool and OS, never anything from the request.
// Success is the tool being found afterwards, not the exit code: `curl ... | bash` ends 0 when the download failed.
// A running install ends with Got6 (its whole process tree), and the next start shows it as interrupted.

export const INSTALL_TIMEOUT_MS = 10 * 60 * 1000
const OUTPUT_KEPT = 8000
const KEEP_BUFFER = 64 * 1024

// The marker kept on disk while an install runs, so a Got6 that stopped mid-install can say so on the next start.
export interface InstallMarker {
  mark(tool: InstallTool): Promise<void>
  clear(): Promise<void>
}

export interface InstallerDeps {
  specs: () => readonly InstallSpec[]
  platform: NodeJS.Platform
  // The environment the installer gets (Got6's own secrets already removed).
  env: () => Record<string, string>
  // The folder it runs in.
  cwd: string
  // Whether a program is on PATH, for what the plans need.
  has: (program: string) => boolean
  // Whether the tool can be found and run now, on PATH or where its installer puts it. This is the success.
  found: (tool: InstallTool) => Promise<boolean>
  // Whether something of that name is already there, even if it cannot run (a mise shim that is not installed, a
  // Windows .cmd): never installed over. Defaults to found.
  present?: (tool: InstallTool) => Promise<boolean>
  spawn: SpawnShell
  // How the row's shell is started.
  launchFor: (row: InstallRow) => ShellLaunch
  marker: InstallMarker
  timeoutMs?: number
  now?: () => number
}

export type StartResult = { ok: true } | { ok: false; error: "bad_tool" | "busy" | "already" | "not_run" }

export interface Installer {
  view(): InstallView
  start(tool: unknown): Promise<StartResult>
  cancel(): boolean
  // When Got6 exits: the installer's whole tree ends, synchronously.
  stopAll(): void
}

export function createInstaller(deps: InstallerDeps, interrupted: InstallTool | null = null): Installer {
  const now = deps.now ?? Date.now
  const timeoutMs = deps.timeoutMs ?? INSTALL_TIMEOUT_MS
  let job: InstallState = interrupted === null ? IDLE_INSTALL : { ...IDLE_INSTALL, tool: interrupted, phase: "interrupted", reason: "Got6 stopped while it was installing. Check again." }
  let live: { process: ShellProcess; stopped: "cancel" | "timeout" | null; exited: boolean } | null = null
  let starting = false
  // A cancel that came while a start was still looking (before any process): the start ends as cancelled.
  let cancelWanted = false

  const specOf = (tool: InstallTool): InstallSpec | null => deps.specs().find((spec) => spec.tool === tool) ?? null
  const plans = (): InstallPlanView[] => INSTALL_TOOLS.flatMap((tool) => {
    const spec = specOf(tool)
    return spec === null ? [] : [planView(spec, deps.platform, deps.has)]
  })

  async function start(tool: unknown): Promise<StartResult> {
    if (!isInstallTool(tool)) return { ok: false, error: "bad_tool" }
    // Decided without a wait between the check and the claim, so two clicks never start two.
    if (live !== null || starting) return { ok: false, error: "busy" }
    starting = true
    cancelWanted = false
    try {
      const spec = specOf(tool)
      const row = spec?.row(deps.platform) ?? null
      if (spec === null || row === null) return { ok: false, error: "not_run" }
      const plan = planView(spec, deps.platform, deps.has)
      if (plan.mode !== "run") return { ok: false, error: "not_run" }
      // A fresh look: a tool that is there is never installed over.
      if (await (deps.present ?? deps.found)(tool).catch(() => false)) return { ok: false, error: "already" }
      const keeper = createOutputKeeper(KEEP_BUFFER)
      const startedAt = now()
      if (cancelWanted) {
        job = { tool, phase: "cancelled", startedAt, endedAt: now(), reason: "You stopped it.", output: "" }
        return { ok: true }
      }
      await deps.marker.mark(tool).catch(() => undefined)
      if (cancelWanted) {
        await deps.marker.clear().catch(() => undefined)
        job = { tool, phase: "cancelled", startedAt, endedAt: now(), reason: "You stopped it.", output: "" }
        return { ok: true }
      }
      let process: ShellProcess
      try {
        process = deps.spawn(deps.launchFor(row), row.script ?? row.command, deps.cwd, deps.env())
      } catch (error) {
        await deps.marker.clear().catch(() => undefined)
        job = { tool, phase: "failed", startedAt, endedAt: now(), reason: `The installer could not start (${error instanceof Error ? error.message : "error"}).`, output: "" }
        return { ok: true }
      }
      const run: { process: ShellProcess; stopped: "cancel" | "timeout" | null; exited: boolean } = { process, stopped: null, exited: false }
      live = run
      const output = (): string => plainOutput(keeper.text()).slice(-OUTPUT_KEPT)
      job = { tool, phase: "running", startedAt, endedAt: null, reason: null, output: "" }
      process.onOutput((chunk) => {
        keeper.add(chunk)
        if (live === run) job = { ...job, output: output() }
      })
      const timer = setTimeout(() => {
        if (run.exited) return
        run.stopped ??= "timeout"
        process.kill()
      }, timeoutMs)
      timer.unref()
      process.onExit((code, error) => {
        clearTimeout(timer)
        run.exited = true
        void (async () => {
          const there = await deps.found(tool).catch(() => false)
          const text = output()
          const reason = there ? null : installReason({ code, error, stopped: run.stopped, output: text, label: spec.label, timeoutMinutes: Math.round(timeoutMs / 60000) })
          job = { tool, phase: there ? "done" : run.stopped === "cancel" ? "cancelled" : "failed", startedAt, endedAt: now(), reason, output: text }
          live = null
          await deps.marker.clear().catch(() => undefined)
        })()
      })
      return { ok: true }
    } finally {
      starting = false
    }
  }

  return {
    view: () => ({ plans: plans(), job }),
    start,
    cancel() {
      if (live === null) {
        if (!starting) return false
        cancelWanted = true
        return true
      }
      // Already ended and being looked at: nothing to stop, and the outcome stays what it was.
      if (live.exited) return false
      live.stopped ??= "cancel"
      live.process.kill()
      return true
    },
    stopAll() {
      live?.process.killNow()
    },
  }
}
