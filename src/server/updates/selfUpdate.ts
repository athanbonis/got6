import type { UpdateChannel, UpdateMode, UpdatePhase, UpdateSource, UpdateView } from "../../shared/update.js"
import type { EngineSnapshot } from "../engine/engine.js"
import type { UpdateFound } from "./updateCheck.js"

// Update when idle: wait until no agent or helper runs, hold new prompts meanwhile, update, then restart.
// A failure keeps the old version and lets the held prompts go. Agent-neutral.

export type CheckResult = { ok: true; found: UpdateFound } | { ok: false; error: string }
export type ApplyResult = { ok: true; changed: boolean } | { ok: false; error: string }

export interface SelfUpdateDeps {
  mode: UpdateMode
  buildId: string
  // The running release, like "v0.1.0".
  version?: string
  // A standing note for the owner, shown with the update notice.
  note?: string
  source?: UpdateSource
  channel(): UpdateChannel
  autoUpdate(): boolean
  check(channel: UpdateChannel): Promise<CheckResult>
  apply(channel: UpdateChannel): Promise<ApplyResult>
  // Ends this process so the supervisor starts the new version.
  restart(): void
  heldCount(): number
  // Every agent and helper is free, on this snapshot.
  allIdle(snapshot: EngineSnapshot): boolean
  // Types held prompts whose agents are free.
  deliver(): Promise<unknown>
  log(line: string): void
  // Milliseconds; Date.now when not given. For the rate limit.
  now?(): number
}

// A button check inside this window gets the last result instead of a new check.
export const CHECK_MIN_GAP_MS = 60_000

export type ScheduleResult = "ok" | "not_supported" | "none" | "busy"

export interface SelfUpdate {
  view(): UpdateView
  holding(): boolean
  schedule(): ScheduleResult
  cancel(): boolean
  checkNow(): Promise<void>
  // The button: checks now unless one ran in the last minute. error is null on success.
  checkFresh(): Promise<{ view: UpdateView; error: string | null }>
  tick(snapshot: EngineSnapshot | null): void
  // Settles once the update started by a tick has ended; for tests.
  settled(): Promise<void>
}

const HOLDING: readonly UpdatePhase[] = ["waiting", "updating", "restarting"]

export function createSelfUpdate(deps: SelfUpdateDeps): SelfUpdate {
  let phase: UpdatePhase = "idle"
  let found: UpdateFound | null = null
  let error: string | null = null
  // A version that failed once is not tried again by itself; the button still can.
  let failedFor: string | null = null
  let checking = false
  let delivering = false
  let running: Promise<void> = Promise.resolve()

  // A result for another channel says nothing about this one.
  const current = (): UpdateFound | null => (found !== null && found.channel === deps.channel() ? found : null)
  const available = (): boolean => current()?.available === true

  let lastAt: number | null = null
  let lastError: string | null = null
  let inFlight: Promise<void> | null = null
  const now = (): number => (deps.now ?? Date.now)()

  const checkNow = async (): Promise<void> => {
    if (checking) return
    checking = true
    try {
      const result = await deps.check(deps.channel())
      // Quiet: a failed check keeps the last result and only logs.
      if (result.ok) {
        found = result.found
        lastError = null
      } else {
        lastError = result.error
        deps.log(`Update check failed: ${result.error}`)
      }
    } catch (thrown) {
      lastError = thrown instanceof Error ? thrown.message : String(thrown)
      deps.log(`Update check failed: ${lastError}`)
    } finally {
      checking = false
      lastAt = now()
    }
  }

  const checkFresh = async (): Promise<{ view: UpdateView; error: string | null }> => {
    const recent = lastAt !== null && now() - lastAt < CHECK_MIN_GAP_MS && (found === null || found.channel === deps.channel())
    if (!recent) {
      inFlight ??= checkNow().finally(() => (inFlight = null))
      await inFlight
    } else if (inFlight !== null) await inFlight
    return { view: self.view(), error: lastError }
  }

  const run = async (target: UpdateFound): Promise<void> => {
    phase = "updating"
    let result: ApplyResult
    try {
      result = await deps.apply(target.channel)
    } catch (thrown) {
      result = { ok: false, error: thrown instanceof Error ? thrown.message : String(thrown) }
    }
    if (!result.ok) {
      phase = "failed"
      error = result.error
      failedFor = target.next
      deps.log(`Update failed: ${result.error}`)
      return
    }
    if (!result.changed) {
      phase = "idle"
      found = { ...target, available: false }
      return
    }
    phase = "restarting"
    deps.restart()
  }

  const self: SelfUpdate = {
    view: () => {
      const known = current()
      return { buildId: deps.buildId, ...(deps.version === undefined ? {} : { version: deps.version }), ...(deps.note === undefined ? {} : { note: deps.note }), ...(deps.source === undefined ? {} : { source: deps.source }), channel: deps.channel(), available: known?.available === true, current: known?.current ?? null, next: known?.next ?? null, mode: deps.mode, phase, held: deps.heldCount(), error }
    },
    holding: () => HOLDING.includes(phase),
    schedule: () => {
      if (deps.mode !== "app") return "not_supported"
      if (phase === "updating" || phase === "restarting") return "busy"
      if (!available()) return "none"
      phase = "waiting"
      error = null
      return "ok"
    },
    cancel: () => {
      if (phase !== "waiting" && phase !== "failed") return false
      phase = "idle"
      error = null
      return true
    },
    checkNow,
    checkFresh,
    tick: (snapshot) => {
      if (found !== null && found.channel !== deps.channel()) void checkNow()
      const known = current()
      if (phase === "idle" && deps.mode === "app" && deps.autoUpdate() && known?.available === true && known.next !== failedFor) phase = "waiting"
      // Nothing to wait for any more (say the channel changed): prompts go again.
      if (phase === "waiting" && known !== null && !known.available) phase = "idle"
      if (phase === "waiting" && snapshot !== null && known !== null && deps.allIdle(snapshot)) running = run(known)
      if (HOLDING.includes(phase) || delivering || deps.heldCount() === 0) return
      delivering = true
      void deps
        .deliver()
        .catch((thrown: unknown) => deps.log(`Held prompts: ${thrown instanceof Error ? thrown.message : String(thrown)}`))
        .finally(() => (delivering = false))
    },
    settled: () => running,
  }
  return self
}
