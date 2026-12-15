import { isSetupCheckId, nextStep, parseProgress, SETUP_STEPS, TOOL_STATES, type HooksState, type HooksView, type SetupCheck, type SetupCheckId, type SetupProgress, type SetupStep } from "../../src/shared/firstRun.js"
import { isRecord } from "../../src/shared/guards.js"

export interface SetupView {
  show: boolean
  progress: SetupProgress
}

const HOOKS_STATES: readonly HooksState[] = ["clean", "found", "unknown"]

const nullableString = (value: unknown): boolean => value === null || typeof value === "string"

export function isSetupView(value: unknown): value is SetupView {
  return isRecord(value) && typeof value.show === "boolean" && isRecord(value.progress)
}

export function setupViewFrom(value: unknown): SetupView | null {
  return isSetupView(value) ? { show: value.show, progress: parseProgress(value.progress) } : null
}

export function isCheck(value: unknown): value is SetupCheck {
  return (
    isRecord(value) &&
    isSetupCheckId(value.id) &&
    TOOL_STATES.some((state) => state === value.state) &&
    typeof value.optional === "boolean" &&
    typeof value.ok === "boolean" &&
    typeof value.text === "string" &&
    nullableString(value.fix) &&
    nullableString(value.command) &&
    nullableString(value.link) &&
    (value.account === null || (isRecord(value.account) && typeof value.account.name === "string" && nullableString(value.account.plan)))
  )
}

export function isCheckList(value: unknown): value is { checks: SetupCheck[] } {
  return isRecord(value) && Array.isArray(value.checks) && value.checks.every(isCheck)
}

const CHECK_LABELS: Record<SetupCheckId, string> = { claude: "Claude Code", gh: "GitHub CLI", git: "git", agy: "Antigravity CLI", codex: "Codex (beta)", herdr: "herdr", tmux: "tmux", orca: "Orca" }

// One row of the checks list: still running, could not be asked, or its answer.
export type CheckState = SetupCheck | "pending" | "failed"

export function checkRow(id: SetupCheckId, state: CheckState): { status: "pending" | "ok" | "missing"; text: string } {
  if (state === "pending") return { status: "pending", text: `${CHECK_LABELS[id]}: checking…` }
  if (state === "failed") return { status: "missing", text: `${CHECK_LABELS[id]}: could not check.` }
  return { status: state.ok ? "ok" : "missing", text: state.text }
}

export function anyPending(states: Readonly<Partial<Record<SetupCheckId, CheckState>>>): boolean {
  return Object.values(states).some((state) => state === "pending")
}

// The steps this desk gets: clean-up only when old entries are there.
// "only" limits it to steps new since the last finish.
export function shownSteps(input: { hooks: HooksState; only?: readonly SetupStep[] | null }): SetupStep[] {
  const only = input.only ?? null
  return SETUP_STEPS.filter((step) => (only === null || only.includes(step)) && (step !== "hooks" || input.hooks === "found"))
}

// One short note for tools Got6 needs and cannot find; null when all is well. Optional tools never show here.
export function problemNote(checks: readonly SetupCheck[]): string | null {
  const missing = checks.filter((check) => !check.ok && !check.optional).map((check) => CHECK_LABELS[check.id])
  if (missing.length === 0) return null
  return `${missing.join(" and ")} ${missing.length === 1 ? "is" : "are"} missing, so some features are off. Setup has the details.`
}

// When a dialog that opened by itself for new steps closes unfinished, the steps to count as skipped; null to save nothing.
// Without this, Esc, Later or a click outside left it to open again on every start.
export function stepsSkippedOnClose(input: { auto: boolean; only: readonly SetupStep[] | null; progress: SetupProgress | null; settled: boolean }): SetupStep[] | null {
  const { auto, only, progress, settled } = input
  if (!auto || settled || only === null || only.length === 0 || progress === null || !progress.finished) return null
  const open = only.filter((step) => progress.steps[step] === undefined)
  return open.length === 0 ? null : open
}

// The step to show, or "wait" while progress is unknown.
export function currentStep(input: { progress: SetupProgress | null; chosen: SetupStep | "done" | null; shown?: readonly SetupStep[] }): SetupStep | "done" | "wait" {
  const { progress, chosen, shown = SETUP_STEPS } = input
  if (progress === null) return "wait"
  return chosen ?? (progress.finished ? (shown[0] ?? "done") : nextStep(progress, shown))
}

// The step after this one among those shown; "done" after the last.
export function stepAfter(step: SetupStep, shown: readonly SetupStep[]): SetupStep | "done" {
  const index = shown.indexOf(step)
  return index === -1 ? nextStepAfterHidden(step, shown) : (shown[index + 1] ?? "done")
}

// A step no longer shown: the first shown one that comes after it in the full order.
function nextStepAfterHidden(step: SetupStep, shown: readonly SetupStep[]): SetupStep | "done" {
  const at = SETUP_STEPS.indexOf(step)
  return shown.find((candidate) => SETUP_STEPS.indexOf(candidate) > at) ?? "done"
}

export function isHooksState(value: unknown): value is HooksState {
  return HOOKS_STATES.some((state) => state === value)
}

// The server's view of old entries in the Claude Code settings; null when unreadable.
export function hooksViewFrom(value: unknown): HooksView | null {
  if (!isRecord(value) || !isHooksState(value.state)) return null
  const items = Array.isArray(value.items) ? value.items.filter((item): item is string => typeof item === "string") : []
  return { state: value.state, items }
}

const STEP_TITLES: Record<SetupStep, string> = {
  checks: "Checks",
  projects: "Your projects",
  you: "You",
  look: "Look",
  extras: "Extras",
  hooks: "Clean up",
}

export function stepTitle(step: SetupStep): string {
  return STEP_TITLES[step]
}

export function stepLabel(step: SetupStep, shown: readonly SetupStep[] = SETUP_STEPS): string {
  return `Step ${shown.indexOf(step) + 1} of ${shown.length}: ${STEP_TITLES[step]}`
}

export function isSetupStep(value: string): value is SetupStep {
  return SETUP_STEPS.some((step) => step === value)
}

const HOOKS_TEXT: Record<HooksState, string> = {
  clean: "Nothing to clean up: your Claude Code settings have no old Got6 entries.",
  found: "An older version added these to your Claude Code settings. Got6 no longer needs them:",
  unknown: "Could not read the Claude Code settings.",
}

export function hooksText(state: HooksState): string {
  return HOOKS_TEXT[state]
}

// The step before this one among those shown; null on the first.
export function stepBefore(step: SetupStep, shown: readonly SetupStep[]): SetupStep | null {
  const index = shown.indexOf(step)
  return index > 0 ? (shown[index - 1] ?? null) : null
}
