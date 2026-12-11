import type { ActivityLog, ActivityPlace, ActivitySummary } from "./activityLog.js"

// Owner's rule: keep an agent's log for 30 days, or until its branch is merged, whichever is later.
// Unknown merge status keeps it. Ending an agent does not cut the 30 days short.

export const ACTIVITY_KEEP_MS = 30 * 24 * 60 * 60_000
export const ACTIVITY_SWEEP_MS = 24 * 60 * 60_000

// true merged, false not, null unknown.
export type MergeCheck = (place: ActivityPlace) => Promise<boolean | null>

// Removed only when every branch it worked on is known merged and it is old enough.
export function shouldRemove(summary: ActivitySummary, merged: readonly (boolean | null)[], now: number, keepMs: number, ended: boolean): boolean {
  if (summary.places.length === 0 || merged.length !== summary.places.length) return false
  if (!merged.every((value) => value === true)) return false
  return now - summary.lastAt > keepMs
}

export interface ActivityCleanup {
  // Returns how many logs were removed; never throws.
  sweep(): Promise<number>
  // After the owner ended the agent; true when its log was removed.
  ended(paneId: string): Promise<boolean>
}

export function createActivityCleanup(deps: { log: Pick<ActivityLog, "summaries" | "remove" | "idle">; merged: MergeCheck; now?: () => number; keepMs?: number }): ActivityCleanup {
  const now = deps.now ?? Date.now
  const keepMs = deps.keepMs ?? ACTIVITY_KEEP_MS

  const check = async (summary: ActivitySummary, ended: boolean): Promise<boolean> => {
    // Too young and not ended: no need to ask gh.
    if (now() - summary.lastAt <= keepMs) return false
    const merged: (boolean | null)[] = []
    for (const place of summary.places) {
      const value = await deps.merged(place).catch(() => null)
      merged.push(value)
      if (value !== true) break
    }
    if (!shouldRemove(summary, merged, now(), keepMs, ended)) return false
    await deps.log.remove(summary.paneId)
    return true
  }

  return {
    async sweep() {
      let removed = 0
      try {
        for (const summary of await deps.log.summaries()) if (await check(summary, false).catch(() => false)) removed++
      } catch {
        // Tried again at the next sweep.
      }
      return removed
    },
    async ended(paneId) {
      try {
        await deps.log.idle()
        const summary = (await deps.log.summaries()).find((candidate) => candidate.paneId === paneId)
        return summary === undefined ? false : await check(summary, true)
      } catch {
        return false
      }
    },
  }
}

// Sweeps now and then every day; returns a stop function.
export function scheduleActivitySweep(cleanup: ActivityCleanup, every: number = ACTIVITY_SWEEP_MS): () => void {
  void cleanup.sweep()
  const timer = setInterval(() => void cleanup.sweep(), every)
  timer.unref()
  return () => clearInterval(timer)
}
