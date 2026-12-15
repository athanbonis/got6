import { isSetupCheckId, parseProgress, SETUP_STEPS, TOOL_STATES, type HooksState, type HooksView, type SetupCheck, type SetupCheckId, type SetupProgress, type SetupStep } from "../../src/shared/firstRun.js"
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

// One check as the page knows it: still running, could not be asked, or its answer.
export type CheckState = SetupCheck | "pending" | "failed"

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

// What leaving Setup saves. "Not now", Esc and a click outside all do the same.
// all: a desk not set up yet counts every open step as skipped, so Setup does not open by itself again.
// new: it opened by itself on a finished desk, for new steps; those count as skipped.
// nothing: already finished here, progress not read yet, or a finished desk's owner opened it by hand.
export type LeaveAction = { save: "nothing" } | { save: "all" | "new"; steps: SetupStep[] }

export function leaveAction(input: { only: readonly SetupStep[] | null; progress: SetupProgress | null; steps: readonly SetupStep[]; settled: boolean }): LeaveAction {
  const { only, progress, steps, settled } = input
  if (settled || progress === null) return { save: "nothing" }
  if (!progress.finished) return { save: "all", steps: [...steps] }
  const open = (only ?? []).filter((step) => progress.steps[step] === undefined)
  return open.length === 0 ? { save: "nothing" } : { save: "new", steps: open }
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

const HOOKS_TEXT: Record<HooksState, string> = {
  clean: "Nothing left to clean up.",
  found: "An older Got6 added these. They do no harm. A backup is made first.",
  unknown: "Could not read the Claude Code settings.",
}

export function hooksText(state: HooksState): string {
  return HOOKS_TEXT[state]
}
