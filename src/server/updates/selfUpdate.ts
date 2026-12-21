import type { UpdateChannel, UpdateMode, UpdatePhase, UpdateSource, UpdateView } from "../../shared/update.js"
import type { EngineSnapshot } from "../engine/engine.js"
import type { UpdateFound } from "./updateCheck.js"

// Update when idle: wait until no agent or helper runs, hold new prompts meanwhile, update, then restart.
// A failure keeps the old version and lets the held prompts go. Restart when idle is the same wait without the update:
// the caller's own turn does not count, and when the wait runs out it gives the busy agents instead. Agent-neutral.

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
  // A supervisor is there to start Got6 again; without one, restart when idle is not offered.
  restartable?: boolean
  heldCount(): number
  // Every agent and helper is free, on this snapshot.
  allIdle(snapshot: EngineSnapshot): boolean
  // The agents that are not free (with their helpers), for restart when idle; without it, allIdle decides and names none.
  busy?(snapshot: EngineSnapshot): { paneId: string; name: string }[]
  // Types held prompts whose agents are free.
  deliver(): Promise<unknown>
  log(line: string): void
  // Milliseconds; Date.now when not given. For the rate limit.
  now?(): number
}

// A button check inside this window gets the last result instead of a new check.
export const CHECK_MIN_GAP_MS = 60_000

export type ScheduleResult = "ok" | "not_supported" | "none" | "busy"

// except: the caller's agent, whose own turn is not waited for. force: restarts now, busy or not.
export interface RestartAsk {
  except: string | null
  force: boolean
  waitMs: number
}
// ok: restarting now. busy: the wait ran out, nothing restarted. updating: an update is already on its way to a restart.
export type RestartOutcome = { ok: true; forced: boolean } | { ok: false; error: "busy"; busy: string[] } | { ok: false; error: "updating" | "not_supported" }

// How long restart when idle waits before it gives up and names who is busy.
export const RESTART_WAIT_MS = 10 * 60_000
// Long enough for the answer to reach the caller before the process ends.
const RESTART_AFTER_MS = 300

export interface SelfUpdate {
  view(): UpdateView
  holding(): boolean
  schedule(): ScheduleResult
  cancel(): boolean
  checkNow(): Promise<void>
  // The button: checks now unless one ran in the last minute. error is null on success.
  checkFresh(): Promise<{ view: UpdateView; error: string | null }>
  tick(snapshot: EngineSnapshot | null): void
  // Holds new prompts and restarts once every other agent and helper is free; see RestartAsk.
  restartWhenIdle(ask: RestartAsk): Promise<RestartOutcome>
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
  // A restart when idle that is waiting, and whether one is already on its way.
  let restartWait: { except: ReadonlySet<string>; until: number; done: (outcome: RestartOutcome) => void; busy: string[] } | null = null
  let restarting = false
  const restartSoon = (): void => {
    restarting = true
    setTimeout(() => deps.restart(), RESTART_AFTER_MS)
  }
  const busyOf = (snapshot: EngineSnapshot, except: ReadonlySet<string>): string[] | null => {
    if (deps.busy === undefined) return deps.allIdle(snapshot) ? [] : null
    return deps.busy(snapshot).flatMap((agent) => (except.has(agent.paneId) ? [] : [agent.name]))
  }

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
    holding: () => HOLDING.includes(phase) || restartWait !== null || restarting,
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
    restartWhenIdle: (ask) => {
      if (deps.restartable !== true) return Promise.resolve({ ok: false, error: "not_supported" })
      if (phase === "updating" || phase === "restarting" || restarting) return Promise.resolve({ ok: false, error: "updating" })
      if (ask.force) {
        restartWait?.done({ ok: true, forced: true })
        restartWait = null
        restartSoon()
        return Promise.resolve({ ok: true, forced: true })
      }
      // A second ask while one waits joins it: the earlier one's caller is not waited for either.
      return new Promise((resolve) => {
        const before = restartWait
        restartWait = {
          except: new Set([...(before?.except ?? []), ...(ask.except === null ? [] : [ask.except])]),
          until: Math.max(now() + ask.waitMs, before?.until ?? 0),
          busy: [],
          done: (outcome) => {
            before?.done(outcome)
            resolve(outcome)
          },
        }
      })
    },
    tick: (snapshot) => {
      if (restartWait !== null && snapshot !== null) {
        const busy = busyOf(snapshot, restartWait.except)
        if (busy !== null) restartWait.busy = busy
        if (busy !== null && busy.length === 0 && phase !== "updating" && phase !== "restarting") {
          restartWait.done({ ok: true, forced: false })
          restartWait = null
          restartSoon()
          return
        }
      }
      if (restartWait !== null && now() >= restartWait.until) {
        const { busy, done } = restartWait
        restartWait = null
        done({ ok: false, error: "busy", busy })
      }
      if (found !== null && found.channel !== deps.channel()) void checkNow()
      const known = current()
      if (phase === "idle" && deps.mode === "app" && deps.autoUpdate() && known?.available === true && known.next !== failedFor) phase = "waiting"
      // Nothing to wait for any more (say the channel changed): prompts go again.
      if (phase === "waiting" && known !== null && !known.available) phase = "idle"
      if (phase === "waiting" && snapshot !== null && known !== null && deps.allIdle(snapshot)) running = run(known)
      if (self.holding() || delivering || deps.heldCount() === 0) return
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
