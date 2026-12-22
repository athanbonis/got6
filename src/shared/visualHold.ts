import { isRecord } from "./guards.js"
import { type CheckOutcome, type Issue } from "./visualRules.js"

// The visual check gate's decisions, pure: what a check result does to a page's link, and the one fix request.
// Errors hold the link; warnings never do. The agent gets one fix request per agent and file.

export const MAX_SHOWN_ISSUES = 5

// Raised when the rules change, so a page checked under older rules is checked again (an entry without it is 1).
export const RULES_VERSION = 2

export type VisualStatus = "none" | "passed" | "held" | "not_checked" | "checking"

// What the web gets for one page.
export interface VisualView {
  status: VisualStatus
  errors: number
  warnings: number
  // Up to five error lines, for the held chip's detail.
  issues: string[]
  readMinutes: number
  // Held, and the agent was just asked to fix this very version.
  fixing: boolean
}

export const NO_VIEW: VisualView = { status: "none", errors: 0, warnings: 0, issues: [], readMinutes: 0, fixing: false }

// Saved per real path in visual-check.json.
export interface VisualEntry {
  mtime: number
  held: boolean
  errors: number
  warnings: number
  issues: string[]
  readMinutes: number
  // The fix request went out for this version of the file.
  fixing: boolean
  checkedAt: number
  rules?: number
}

// A "not checked" result gives nothing: the link stays as it was.
export function decide(outcome: CheckOutcome, input: { mtime: number; now: number }): VisualEntry | null {
  if (outcome.state !== "checked") return null
  const errors = outcome.errors
  const entry: VisualEntry = {
    mtime: input.mtime,
    held: errors.length > 0,
    errors: errors.length,
    warnings: outcome.warnings.length,
    issues: errors.slice(0, MAX_SHOWN_ISSUES).map(issueLine),
    readMinutes: outcome.metrics.readMinutes,
    fixing: false,
    checkedAt: input.now,
    rules: RULES_VERSION,
  }
  return entry
}

export function issueLine(issue: Issue): string {
  return `${issue.code}: ${issue.msg}${issue.at === undefined ? "" : ` @${issue.at}`}`.slice(0, 200)
}

export function viewOf(entry: VisualEntry | null): VisualView {
  if (entry === null) return NO_VIEW
  return { status: entry.held ? "held" : "passed", errors: entry.errors, warnings: entry.warnings, issues: entry.issues, readMinutes: entry.readMinutes, fixing: entry.held && entry.fixing }
}

export function fixPrompt(file: string, entry: Pick<VisualEntry, "errors" | "issues">): string {
  const more = entry.errors > entry.issues.length ? [`(+${entry.errors - entry.issues.length} more)`] : []
  return [
    `Got6's visual check found ${entry.errors} problem${entry.errors === 1 ? "" : "s"} in ${file}. The owner sees it marked as held until it passes.`,
    ...entry.issues.map((line) => `- ${line}`),
    ...more,
    "Fix them in the same file, then link it again in one short reply. This is the only fix request.",
  ].join("\n")
}

export function isVisualEntry(value: unknown): value is VisualEntry {
  return isRecord(value) && typeof value.mtime === "number" && typeof value.held === "boolean" && typeof value.errors === "number" && typeof value.warnings === "number" && Array.isArray(value.issues) && value.issues.every((line) => typeof line === "string") && typeof value.readMinutes === "number" && typeof value.fixing === "boolean" && typeof value.checkedAt === "number" && (value.rules === undefined || typeof value.rules === "number")
}

// The entry still answers for this version of the file under today's rules.
export const isCurrent = (entry: Pick<VisualEntry, "mtime" | "rules">, mtime: number): boolean => entry.mtime === mtime && (entry.rules ?? 1) === RULES_VERSION

export function isVisualView(value: unknown): value is VisualView {
  return isRecord(value) && (value.status === "none" || value.status === "passed" || value.status === "held" || value.status === "not_checked" || value.status === "checking") && typeof value.errors === "number" && typeof value.warnings === "number" && Array.isArray(value.issues) && typeof value.readMinutes === "number" && typeof value.fixing === "boolean"
}

export const minutesText = (minutes: number): string => `${minutes < 0.1 ? "<0.1" : minutes} min read`

