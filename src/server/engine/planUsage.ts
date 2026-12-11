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
  let running = false

  const poll = async (account: PlanAccount, failures: number): Promise<void> => {
    const reading = await safeRead(account.source, options.deps)
    if (!running) return
    const at = options.deps.now()
    const { accountLabel, kind } = account
    if (reading.status === "ok") options.onUpdate({ accountLabel, kind, windows: reading.windows, at })
    else if (reading.status === "signedOut") options.onUpdate({ accountLabel, kind, problem: account.source.signInNote, at })
    // An unavailable login is not checked again this run.
    if (reading.status === "unavailable") return
    const next = reading.status === "ok" ? 0 : failures + 1
    cancels.set(account, schedule(() => void poll(account, next), nextPollDelay(next)))
  }

  return {
    start() {
      if (running) return
      running = true
      for (const account of options.accounts) void poll(account, 0)
    },
    stop() {
      running = false
      for (const cancel of cancels.values()) cancel()
      cancels.clear()
    },
  }
}
