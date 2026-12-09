import { isRecord } from "./guards.js"

// What an agent run by Got6 did during one reply: its "What it did" log.

// What kind of step a tool call is, decided by the agent's adapter from the tool's name.
export type ToolCategory = "command" | "read" | "edit" | "search" | "web" | "helper" | "other"

export const TOOL_CATEGORIES: readonly ToolCategory[] = ["command", "read", "edit", "search", "web", "helper", "other"]

// helper: the id of the helper's (subagent's) starting call, when a helper made the call; null for the agent itself.
export type ActivityStep =
  | { kind: "tool"; toolUseId: string | null; name: string; category: ToolCategory; input: string; helper: string | null }
  | { kind: "result"; toolUseId: string | null; output: string; error: boolean; helper: string | null }
  | { kind: "helper"; helperId: string; name: string; running: boolean; summary: string }
  | { kind: "permission"; toolName: string; description: string; allowed: boolean; reason: string }
  | { kind: "error"; text: string }
  | { kind: "usage"; ok: boolean; costUsd: number | null; inputTokens: number | null; outputTokens: number | null; durationMs: number | null; cacheReadTokens?: number | null; cacheWriteTokens?: number | null }
  // It slept (its process was stopped while idle) and woke; ISO times. savedBytes: its memory, when known.
  | { kind: "sleep"; sleptAt: string; wokeAt: string; savedBytes: number | null }

export interface ActivityEntry {
  at: string
  step: ActivityStep
}

// One page of a reply's log; next: where the next page starts, null when this is the last.
export interface ActivityPage {
  entries: ActivityEntry[]
  next: number | null
}

// Bounds per item, so one huge output cannot fill the log.
export const MAX_ACTIVITY_TEXT = 64 * 1024

export function boundedText(text: string, max: number = MAX_ACTIVITY_TEXT): string {
  return text.length > max ? `${text.slice(0, max)}\n[cut: ${text.length - max} characters]` : text
}

function isNullableNumber(value: unknown): value is number | null {
  return value === null || (typeof value === "number" && Number.isFinite(value))
}

// Absent on records from before cache tokens were kept.
function isOptionalNumber(value: unknown): boolean {
  return value === undefined || isNullableNumber(value)
}

function isNullableString(value: unknown): value is string | null {
  return value === null || typeof value === "string"
}

function isCategory(value: unknown): value is ToolCategory {
  return TOOL_CATEGORIES.some((category) => category === value)
}

export function isActivityStep(value: unknown): value is ActivityStep {
  if (!isRecord(value)) return false
  switch (value.kind) {
    case "tool":
      return isNullableString(value.toolUseId) && typeof value.name === "string" && isCategory(value.category) && typeof value.input === "string" && isNullableString(value.helper)
    case "result":
      return isNullableString(value.toolUseId) && typeof value.output === "string" && typeof value.error === "boolean" && isNullableString(value.helper)
    case "helper":
      return typeof value.helperId === "string" && typeof value.name === "string" && typeof value.running === "boolean" && typeof value.summary === "string"
    case "permission":
      return typeof value.toolName === "string" && typeof value.description === "string" && typeof value.allowed === "boolean" && typeof value.reason === "string"
    case "error":
      return typeof value.text === "string"
    case "usage":
      return typeof value.ok === "boolean" && isNullableNumber(value.costUsd) && isNullableNumber(value.inputTokens) && isNullableNumber(value.outputTokens) && isNullableNumber(value.durationMs) && isOptionalNumber(value.cacheReadTokens) && isOptionalNumber(value.cacheWriteTokens)
    case "sleep":
      return typeof value.sleptAt === "string" && typeof value.wokeAt === "string" && isNullableNumber(value.savedBytes)
    default:
      return false
  }
}

export function isActivityEntry(value: unknown): value is ActivityEntry {
  return isRecord(value) && typeof value.at === "string" && isActivityStep(value.step)
}

export function isActivityPage(value: unknown): value is ActivityPage {
  return isRecord(value) && Array.isArray(value.entries) && value.entries.every(isActivityEntry) && (value.next === null || (typeof value.next === "number" && Number.isInteger(value.next) && value.next > 0))
}
