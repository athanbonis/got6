import type { PrBase, PrEvent, PrFacts, PrRef } from "../../shared/prWatch.js"
import { latestAt, prVerdict, timeoutLine } from "../../shared/prWatch.js"

// A blocking wait on a pull request: code does the polling, the caller gets one coded line. Agent-neutral.

// A look at the PR; null when gh could not answer. `missing`: gh is not installed.
export type ReadPr = (ref: PrRef) => Promise<{ facts: PrFacts | null; missing?: boolean }>

// Milliseconds between looks: quick at first, then every 30 s.
export const POLL_STEPS_MS: readonly number[] = [5_000, 5_000, 10_000, 15_000, 30_000]
export const MAX_FAILED_LOOKS = 4

export const pollDelay = (look: number): number => POLL_STEPS_MS[Math.min(look, POLL_STEPS_MS.length - 1)] as number

export interface WaitDeps {
  read: ReadPr
  now: () => number
  // Resolves after ms, or at once when the signal aborts.
  sleep: (ms: number, signal: AbortSignal) => Promise<void>
  signal: AbortSignal
  // Called with the newest comment or review time once a comment or review ended the wait, so it is not told again.
  seen?: (at: number) => void
}

export type WaitOutcome = { done: true; line: string } | { done: false; line: string }

// Looks at the PR until a wanted event, the timeout or an abort. `done: false` only on abort (the caller gave up).
// since: only comments and reviews after it are new (ms).
export async function waitForPr(deps: WaitDeps, ref: PrRef, events: readonly PrEvent[], timeoutMs: number, since: number = deps.now()): Promise<WaitOutcome> {
  const end = deps.now() + timeoutMs
  const base: PrBase = { since, requested: null }
  const asked: PrRef = { ...ref, inline: events.includes("comments") }
  let last: PrFacts | null = null
  let failed = 0
  for (let look = 0; ; look++) {
    if (deps.signal.aborted) return { done: false, line: "aborted" }
    const seen = await deps.read(asked).catch(() => ({ facts: null }) as { facts: PrFacts | null; missing?: boolean })
    if (seen.missing === true) return { done: true, line: "error: gh is not installed" }
    if (seen.facts === null) {
      failed++
      if (failed >= MAX_FAILED_LOOKS) return { done: true, line: `error: gh could not read ${ref.repo}#${ref.number}` }
    } else {
      failed = 0
      last = seen.facts
      // The review requests at the first look are the ones already there.
      base.requested ??= seen.facts.requested
      const verdict = prVerdict(seen.facts, events, base)
      if (verdict !== null) {
        if (events.includes("comments") || events.includes("review")) deps.seen?.(Math.max(latestAt(seen.facts), since))
        return { done: true, line: verdict }
      }
    }
    const left = end - deps.now()
    if (left <= 0) return { done: true, line: timeoutLine(timeoutMs, last, events) }
    await deps.sleep(Math.min(pollDelay(look), left), deps.signal)
  }
}

// A plain timer: the line once the time has passed.
export async function waitTimer(deps: Pick<WaitDeps, "sleep" | "signal">, ms: number): Promise<WaitOutcome> {
  await deps.sleep(ms, deps.signal)
  return deps.signal.aborted ? { done: false, line: "aborted" } : { done: true, line: timeoutLine(ms, null, []).replace("timeout", "timer") }
}
