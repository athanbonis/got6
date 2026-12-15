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

// What Got6 needs (claude, gh, git) and the optional agents: agy (Antigravity, beta) and codex (beta).
export const CHECK_IDS = ["claude", "gh", "git", "agy", "codex"] as const
export type CheckId = (typeof CHECK_IDS)[number]
// Other tools "Your projects" can read from. All optional.
export const SOURCE_CHECK_IDS = ["herdr", "tmux", "orca"] as const
export type SourceCheckId = (typeof SOURCE_CHECK_IDS)[number]
export type SetupCheckId = CheckId | SourceCheckId
export const ALL_CHECK_IDS: readonly SetupCheckId[] = [...CHECK_IDS, ...SOURCE_CHECK_IDS]

const NEEDED_CHECKS: readonly SetupCheckId[] = ["claude", "gh", "git"]

export function isSetupCheckId(value: unknown): value is SetupCheckId {
  return ALL_CHECK_IDS.some((id) => id === value)
}

// Got6 works without it: a missing optional tool is never a failure.
export function isOptionalCheck(id: SetupCheckId): boolean {
  return !NEEDED_CHECKS.includes(id)
}

// ready: found, and signed in as far as can be told (the text says when it can't).
// no-answer: installed, but did not answer. failed: there, but it cannot run.
export const TOOL_STATES = ["ready", "sign-in", "missing", "no-answer", "failed"] as const
export type ToolState = (typeof TOOL_STATES)[number]

// Who is signed in. Never sent to a paired device.
export interface CheckAccount {
  // Claude: the email. GitHub: the account name.
  name: string
  // Claude's plan, when known.
  plan: string | null
}

export interface SetupCheck {
  id: SetupCheckId
  state: ToolState
  optional: boolean
  // Nothing to do: ready, or optional and missing.
  ok: boolean
  // One plain line: what was found.
  text: string
  // One line on what to do, and a command to copy; null when there is none.
  fix: string | null
  command: string | null
  // The tool's own install page, when it is missing; also there when no command fits this computer.
  link: string | null
  account: CheckAccount | null
}

// One check's answer; ok and optional follow from the id and the state.
export function setupCheck(id: SetupCheckId, state: ToolState, text: string, more: Partial<Pick<SetupCheck, "fix" | "command" | "link" | "account">> = {}): SetupCheck {
  const optional = isOptionalCheck(id)
  return { id, state, optional, ok: state === "ready" || (optional && state === "missing"), text, fix: more.fix ?? null, command: more.command ?? null, link: more.link ?? null, account: more.account ?? null }
}

// Entries an older version added to the Claude Code settings: none, some, or the settings could not be read.
export type HooksState = "clean" | "found" | "unknown"

// What the setup page shows: the state and, when found, each entry in plain words.
export interface HooksView {
  state: HooksState
  items: string[]
}
