import type { LimitWindow } from "../../shared/types.js"

// Plan usage read straight from a provider with the agent's own saved login. Agent-neutral:
// each adapter supplies a source; this module only schedules reads and passes readings on.

export interface PlanWindows {
  fiveHour: LimitWindow | null
  sevenDay: LimitWindow | null
}

export type PlanReading =
  | { status: "ok"; windows: PlanWindows }
  // No login, an expired one, or one the provider refused: the owner must sign in in the agent.
  | { status: "signedOut" }
  | { status: "failed" }
  // This machine keeps the login where the source cannot read it; nothing is shown.
  | { status: "unavailable" }

export interface PlanUsageDeps {
  fetch: typeof fetch
  env: Readonly<Record<string, string | undefined>>
  homedir: string
  platform: NodeJS.Platform
  now: () => number
  readFile: (file: string, maxBytes: number) => Promise<string | null>
}

export interface PlanUsageSource {
  read(deps: PlanUsageDeps): Promise<PlanReading>
  // Shown when the login is missing or expired, as written.
  signInNote: string
  // For the setup check: signed in or not, null when unknown. Reads only; never starts the agent.
  // exists: whether a file is there, for a source that must not open the login file.
  signedIn?(deps: Pick<PlanUsageDeps, "env" | "homedir" | "platform" | "readFile"> & { exists?: (file: string) => Promise<boolean> }): Promise<boolean | null>
}

export interface PlanAccount {
  accountLabel: string
  kind: string
  source: PlanUsageSource
}

export type PlanUpdate =
  | { accountLabel: string; kind: string; windows: PlanWindows; at: number }
  | { accountLabel: string; kind: string; problem: string; at: number }

export const POLL_EVERY_MS = 5 * 60_000
const MAX_BACKOFF_MS = 60 * 60_000
// While a login is not used, whether it is used now is asked again this often (local facts only; no read).
export const RECHECK_MS = 15_000

// After a failure or a missing login, wait longer each time, up to an hour.
export function nextPollDelay(failures: number): number {
  if (failures <= 0) return POLL_EVERY_MS
  return Math.min(MAX_BACKOFF_MS, POLL_EVERY_MS * 2 ** Math.min(failures, 10))
}

type Cancel = () => void

export interface PlanUsagePollerOptions {
  accounts: readonly PlanAccount[]
  deps: PlanUsageDeps
  onUpdate: (update: PlanUpdate) => void
  schedule?: (run: () => void, ms: number) => Cancel
  // Whether this account's login is read now; false: nothing is read and it is asked again soon. Absent: always read.
  // A failure to tell reads (as before), so a broken check never hides a reading.
  shouldRead?: (account: PlanAccount) => Promise<boolean>
}

export interface PlanUsagePoller {
  start(): void
  stop(): void
}

function defaultSchedule(run: () => void, ms: number): Cancel {
  const timer = setTimeout(run, ms)
  timer.unref()
  return () => clearTimeout(timer)
}

async function safeRead(source: PlanUsageSource, deps: PlanUsageDeps): Promise<PlanReading> {
  try {
    return await source.read(deps)
  } catch {
    // A source must not throw; if one does, its error is dropped unread so nothing secret can travel on.
    return { status: "failed" }
  }
}

export function createPlanUsagePoller(options: PlanUsagePollerOptions): PlanUsagePoller {
  const schedule = options.schedule ?? defaultSchedule
  const cancels = new Map<PlanAccount, Cancel>()
  // Per account: failures so far and when the next read is due, kept across a pause so a back-off or the normal pace holds.
  const tracks = new Map<PlanAccount, { failures: number; dueAt: number }>()
  let running = false

  const later = (account: PlanAccount, run: () => void, ms: number): void => {
    cancels.set(account, schedule(run, ms))
  }
  const wanted = async (account: PlanAccount): Promise<boolean> => {
    try {
      return options.shouldRead === undefined || (await options.shouldRead(account))
    } catch {
      return true
    }
  }

  const readNow = async (account: PlanAccount): Promise<void> => {
    const failures = tracks.get(account)?.failures ?? 0
    const reading = await safeRead(account.source, options.deps)
    if (!running) return
    const at = options.deps.now()
    const { accountLabel, kind } = account
    if (reading.status === "ok") options.onUpdate({ accountLabel, kind, windows: reading.windows, at })
    else if (reading.status === "signedOut") options.onUpdate({ accountLabel, kind, problem: account.source.signInNote, at })
    // An unavailable login is not checked again this run.
    if (reading.status === "unavailable") return
    const next = reading.status === "ok" ? 0 : failures + 1
    tracks.set(account, { failures: next, dueAt: at + nextPollDelay(next) })
    later(account, () => void poll(account), nextPollDelay(next))
  }

  // Its time has come: read it if it is used, else wait and look again.
  const poll = async (account: PlanAccount): Promise<void> => {
    if (!running) return
    if (!(await wanted(account))) return pause(account)
    if (!running) return
    await readNow(account)
  }

  const pause = (account: PlanAccount): void => later(account, () => void resume(account), RECHECK_MS)

  // Looking again while paused: once used it is read at once, unless a read was made lately and its time has not come.
  const resume = async (account: PlanAccount): Promise<void> => {
    if (!running) return
    if (!(await wanted(account))) return pause(account)
    if (!running) return
    const wait = (tracks.get(account)?.dueAt ?? 0) - options.deps.now()
    if (wait > 0) later(account, () => void poll(account), wait)
    else await readNow(account)
  }

  return {
    start() {
      if (running) return
      running = true
      for (const account of options.accounts) void poll(account)
    },
    stop() {
      running = false
      for (const cancel of cancels.values()) cancel()
      cancels.clear()
    },
  }
}
