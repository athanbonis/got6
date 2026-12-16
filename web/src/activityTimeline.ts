import type { ActivityEntry, ToolCategory } from "../../src/shared/activity.js"
import { memText } from "./resourceView.js"

// The "What it did" panel's steps, built from a reply's log.

export type TimelineIcon = ToolCategory | "permission" | "error" | "usage" | "sleep"

export interface TimelineItem {
  key: string
  icon: TimelineIcon
  title: string
  // One short line after the title: the command, file or pattern.
  summary: string
  input: string | null
  output: string | null
  outputLabel: string
  error: boolean
  // Made by a helper (subagent), not the agent itself.
  byHelper: boolean
}

// Longer outputs start folded.
export const LONG_OUTPUT_LINES = 12
export const LONG_OUTPUT_CHARS = 1500
const MAX_SUMMARY = 120
// Input fields that say best what a call does.
const SUMMARY_FIELDS = ["command", "file_path", "notebook_path", "pattern", "path", "url", "query", "description", "prompt", "folder"]

export function isLongOutput(text: string): boolean {
  return text.length > LONG_OUTPUT_CHARS || text.split("\n").length > LONG_OUTPUT_LINES
}

export function lineCount(text: string): number {
  return text === "" ? 0 : text.split("\n").length
}

export function oneLine(text: string): string {
  const flat = text.replace(/\s+/g, " ").trim()
  return flat.length > MAX_SUMMARY ? `${flat.slice(0, MAX_SUMMARY - 1)}…` : flat
}

export function inputSummary(input: string): string {
  let parsed: unknown
  try {
    parsed = JSON.parse(input)
  } catch {
    return oneLine(input)
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return oneLine(input)
  const fields = new Map(Object.entries(parsed))
  for (const name of SUMMARY_FIELDS) {
    const value = fields.get(name)
    if (typeof value === "string" && value.trim() !== "") return oneLine(value)
  }
  return ""
}

function money(costUsd: number): string {
  return costUsd < 0.01 ? `$${costUsd.toFixed(4)}` : `$${costUsd.toFixed(2)}`
}

export function usageSummary(step: { costUsd: number | null; inputTokens: number | null; outputTokens: number | null; durationMs: number | null }): string {
  const parts: string[] = []
  if (step.costUsd !== null) parts.push(money(step.costUsd))
  if (step.inputTokens !== null || step.outputTokens !== null) parts.push(`${step.inputTokens ?? 0} in / ${step.outputTokens ?? 0} out tokens`)
  if (step.durationMs !== null) parts.push(`${(step.durationMs / 1000).toFixed(1)} s`)
  return parts.join(" · ")
}

function clock(iso: string): string {
  const at = new Date(iso)
  return Number.isNaN(at.getTime()) ? iso : `${String(at.getHours()).padStart(2, "0")}:${String(at.getMinutes()).padStart(2, "0")}`
}

// "Slept 10:00, woke 11:05 · freed about 286 MB" (local time).
export function sleepSummary(step: { sleptAt: string; wokeAt: string; savedBytes: number | null }): string {
  const freed = step.savedBytes === null ? "memory not measured" : `freed about ${memText(step.savedBytes)}`
  return `Slept ${clock(step.sleptAt)}, woke ${clock(step.wokeAt)} · ${freed}`
}

// Pairs each call with its result; the rest stays in order.
export function timelineOf(entries: readonly ActivityEntry[]): TimelineItem[] {
  const items: TimelineItem[] = []
  const calls = new Map<string, TimelineItem>()
  entries.forEach(({ step }, index) => {
    const key = `s${index}`
    switch (step.kind) {
      case "tool": {
        const item: TimelineItem = { key, icon: step.category, title: step.name, summary: inputSummary(step.input), input: step.input, output: null, outputLabel: "Output", error: false, byHelper: step.helper !== null }
        if (step.toolUseId !== null) calls.set(step.toolUseId, item)
        items.push(item)
        return
      }
      case "result": {
        const call = step.toolUseId === null ? undefined : calls.get(step.toolUseId)
        if (call !== undefined && call.output === null) {
          call.output = step.output
          call.error = step.error
          return
        }
        items.push({ key, icon: "other", title: "Result", summary: "", input: null, output: step.output, outputLabel: "Output", error: step.error, byHelper: step.helper !== null })
        return
      }
      case "helper":
        items.push({ key, icon: "helper", title: step.running ? "Sub-agent started" : "Sub-agent finished", summary: oneLine(step.name), input: null, output: step.summary === "" ? null : step.summary, outputLabel: "Summary", error: false, byHelper: false })
        return
      case "permission":
        items.push({ key, icon: "permission", title: step.allowed ? `Allowed ${step.toolName}` : `Denied ${step.toolName}`, summary: oneLine(step.description), input: step.description === "" ? null : step.description, output: step.reason === "" ? null : step.reason, outputLabel: "Reason", error: false, byHelper: false })
        return
      case "error":
        items.push({ key, icon: "error", title: "Error", summary: oneLine(step.text), input: null, output: step.text, outputLabel: "Message", error: true, byHelper: false })
        return
      case "sleep":
        items.push({ key, icon: "sleep", title: "Slept while idle", summary: sleepSummary(step), input: null, output: null, outputLabel: "", error: false, byHelper: false })
        return
      case "usage":
        items.push({ key, icon: "usage", title: step.ok ? "Finished" : "Ended with an error", summary: usageSummary(step), input: null, output: null, outputLabel: "", error: !step.ok, byHelper: false })
        return
    }
  })
  return items
}
