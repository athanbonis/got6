import { isCheckId, parseProgress, SETUP_STEPS, TOOL_STATES, type HooksState, type HooksView, type SetupCheck, type CheckId, type SetupProgress, type SetupStep } from "../../src/shared/firstRun.js"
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
    isCheckId(value.id) &&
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

const CHECK_LABELS: Record<CheckId, string> = { claude: "Claude Code", gh: "GitHub CLI", git: "git", agy: "Antigravity CLI", codex: "Codex (beta)" }

// One check as the page knows it: still running, could not be asked, or its answer.
export type CheckState = SetupCheck | "pending" | "failed"

// The steps this desk gets: clean-up only when old entries are there.
// "only" limits it to steps new since the last finish.
export function shownSteps(input: { hooks: HooksState; only?: readonly SetupStep[] | null }): SetupStep[] {
  const only = input.only ?? null
  return SETUP_STEPS.filter((step) => (only === null || only.includes(step)) && (step !== "hooks" || input.hooks === "found"))
}

// One short note when no agent works or a tool Got6 needs is not ready; null when all is well. No single agent is needed, so none
// is ever named here, and neither is gh (optional). agentWorks null: can't be told, so it says nothing about it.
// A check with no answer says nothing either: that is not a problem with the tool.
const NOTE_STATES: readonly { state: SetupCheck["state"]; one: string; many: string }[] = [
  { state: "missing", one: "is missing", many: "are missing" },
  { state: "sign-in", one: "needs a sign-in", many: "need a sign-in" },
  { state: "failed", one: "can't run", many: "can't run" },
]

export function problemNote(checks: readonly SetupCheck[], agentWorks: boolean | null): string | null {
  const needed = checks.filter((check) => !check.ok && !check.optional && check.id !== "gh")
  const tools = NOTE_STATES.flatMap(({ state, one, many }) => {
    const names = needed.filter((check) => check.state === state).map((check) => CHECK_LABELS[check.id])
    return names.length === 0 ? [] : [`${names.join(" and ")} ${names.length === 1 ? one : many}`]
  })
  const parts = [agentWorks === false ? "None of your agents works yet" : null, ...tools].filter((part) => part !== null)
  return parts.length === 0 ? null : `${parts.join(" and ")}, so some features are off. Setup has the details.`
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
