import { stepPercent, type ProgressJob } from "./progress.js"
import type { StepRow } from "./progressView.js"

// Which rows of the Progress tab start open. Work in hand and anything that needs the owner opens; finished and
// not-yet-started rows stay one line. A row the owner opened or closed by hand keeps that while the tab is open.

export type OpenChoices = ReadonlyMap<string, boolean>

// A job in "Now" is in progress, so it opens; a finished one, or one with no step list yet, stays shut.
export function jobOpensAtFirst(job: Pick<ProgressJob, "state" | "steps">): boolean {
  return job.state === "running" && stepPercent(job.steps) !== null
}

// A plan step opens when it is the step in hand, needs the owner's OK, or failed; done, skipped and later steps stay shut.
export function stepOpensAtFirst(row: Pick<StepRow, "state" | "current" | "needsOk">): boolean {
  return row.needsOk || row.state === "failed" || (row.state === "open" && row.current)
}

export function isOpen(choices: OpenChoices, key: string, atFirst: boolean): boolean {
  return choices.get(key) ?? atFirst
}

// The owner's tap: flips what is shown now and remembers it.
export function toggled(choices: OpenChoices, key: string, atFirst: boolean): Map<string, boolean> {
  const next = new Map(choices)
  next.set(key, !isOpen(choices, key, atFirst))
  return next
}

export const jobKey = (paneId: string): string => `job:${paneId}`
export const stepKey = (text: string): string => `step:${text}`
