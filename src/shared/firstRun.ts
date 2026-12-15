import { isRecord } from "./guards.js"

// First-run setup: each step can be done or skipped, and progress is saved so it can be resumed.
// "hooks" shows only when old entries are there. Finishing drops the owner on the Lead page; spaces start from there.
export const SETUP_STEPS = ["checks", "projects", "you", "look", "extras", "hooks"] as const
export type SetupStep = (typeof SETUP_STEPS)[number]
export type StepOutcome = "done" | "skipped"

// The flow version in which each step first appeared. Raise FLOW_VERSION and add steps here to show them to users who already finished.
export const STEP_ADDED: Readonly<Record<SetupStep, number>> = { checks: 1, projects: 3, you: 1, look: 2, extras: 2, hooks: 1 }
export const FLOW_VERSION = 3
// A finished setup saved before versions were tracked had seen version 1.
const UNTRACKED_VERSION = 1

export interface SetupProgress {
  steps: Partial<Record<SetupStep, StepOutcome>>
  finished: boolean
  // The flow version when setup was last finished or skipped.
  version?: number
  // Set when the whole flow was skipped at once; checks then run quietly and problems show as a note.
  skippedAll?: boolean
}

export const EMPTY_PROGRESS: SetupProgress = Object.freeze({ steps: Object.freeze({}), finished: false })

function isStep(value: string): value is SetupStep {
  return SETUP_STEPS.some((step) => step === value)
}

function isOutcome(value: unknown): value is StepOutcome {
  return value === "done" || value === "skipped"
}

export function parseProgress(value: unknown): SetupProgress {
  if (!isRecord(value)) return EMPTY_PROGRESS
  const steps: Partial<Record<SetupStep, StepOutcome>> = {}
  if (isRecord(value.steps)) {
    for (const [key, outcome] of Object.entries(value.steps)) if (isStep(key) && isOutcome(outcome)) steps[key] = outcome
  }
  const version = typeof value.version === "number" && Number.isInteger(value.version) && value.version >= 0 ? value.version : null
  return { steps, finished: value.finished === true, ...(version === null ? {} : { version }), ...(value.skippedAll === true ? { skippedAll: true } : {}) }
}

export function withOutcome(progress: SetupProgress, step: SetupStep, outcome: StepOutcome): SetupProgress {
  return { ...progress, steps: { ...progress.steps, [step]: outcome } }
}

// Keeps skippedAll (quiet checks) unless the owner went through the checks step, e.g. a skipped desk finishing only new steps.
export function finished(progress: SetupProgress): SetupProgress {
  const quiet = progress.skippedAll === true && progress.steps.checks !== "done"
  return { steps: { ...progress.steps }, finished: true, version: FLOW_VERSION, ...(quiet ? { skippedAll: true } : {}) }
}

// "Skip setup": every step still open counts as skipped, so each keeps its default.
export function skippedAll(progress: SetupProgress, shown: readonly SetupStep[]): SetupProgress {
  const steps = { ...progress.steps }
  for (const step of shown) steps[step] ??= "skipped"
  return { ...finished({ ...progress, steps }), skippedAll: true }
}

// Closing a dialog that opened by itself with only new steps: those still open count as skipped, so it does not reopen.
// Unlike "Skip setup", checks stay as they were (skippedAll is kept, not set).
export function skippedNew(progress: SetupProgress, shown: readonly SetupStep[]): SetupProgress {
  const steps = { ...progress.steps }
  for (const step of shown) steps[step] ??= "skipped"
  return { ...progress, steps, finished: true, version: FLOW_VERSION }
}

export function nextStep(progress: SetupProgress, steps: readonly SetupStep[] = SETUP_STEPS): SetupStep | "done" {
  return steps.find((step) => progress.steps[step] === undefined) ?? "done"
}

// Steps added since this desk last finished or skipped setup; none until it has.
export function newSteps(progress: SetupProgress): SetupStep[] {
  if (!progress.finished) return []
  const seen = progress.version ?? UNTRACKED_VERSION
  return SETUP_STEPS.filter((step) => STEP_ADDED[step] > seen)
}

// Opens by itself on a first run (no spaces yet, setup not finished), or after an update that added steps.
export function shouldShowSetup(input: { progress: SetupProgress; spaceCount: number }): boolean {
  if (input.progress.finished) return newSteps(input.progress).length > 0
  return input.spaceCount === 0
}

// agy (Antigravity, beta) and codex (Codex, beta) are optional: their rows are never a failure.
export const CHECK_IDS = ["claude", "gh", "git", "agy", "codex"] as const
export type CheckId = (typeof CHECK_IDS)[number]

export function isCheckId(value: unknown): value is CheckId {
  return CHECK_IDS.some((id) => id === value)
}

export interface SetupCheck {
  id: CheckId
  ok: boolean
  // One plain line: what was found.
  text: string
  // One line on how to fix it, and a command to copy; null when ok or nothing to copy.
  fix: string | null
  command: string | null
}

// Entries an older version added to the Claude Code settings: none, some, or the settings could not be read.
export type HooksState = "clean" | "found" | "unknown"

// What the setup page shows: the state and, when found, each entry in plain words.
export interface HooksView {
  state: HooksState
  items: string[]
}
