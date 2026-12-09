import type { ScreenItem, ScreenPage } from "../../src/shared/screen.js"
import type { Agent } from "../../src/shared/types.js"
import { inputSummary, isLongOutput, lineCount, oneLine, sleepSummary, usageSummary } from "./activityTimeline.js"

// "See my screen": the agent's session as terminal lines, its pages joined, and when to follow the bottom.

export type ScreenTone = "prompt" | "text" | "tool" | "helper" | "error" | "note"

export interface ScreenLine {
  key: string
  tone: ScreenTone
  text: string
  // 1: made by a sub-agent.
  indent: 0 | 1
  // Shown dimmed under the line, folded when long.
  output: string | null
  error: boolean
  // The reply this line is, so a view opened from it can find it.
  replyId: string | null
}

const FOLD_LINES = 4
const FOLD_CHARS = 400
// Within this many pixels of the end counts as at the bottom.
const BOTTOM_SLACK = 32

function line(key: string, tone: ScreenTone, text: string, more: Partial<ScreenLine> = {}): ScreenLine {
  return { key, tone, text, indent: 0, output: null, error: tone === "error", replyId: null, ...more }
}

// Pairs each call with its result; the rest stays in order.
export function screenLines(items: readonly ScreenItem[]): ScreenLine[] {
  const lines: ScreenLine[] = []
  const calls = new Map<string, ScreenLine>()
  for (const item of items) {
    if (item.kind === "prompt") {
      lines.push(line(item.key, "prompt", `> ${item.text}`))
      continue
    }
    if (item.kind === "reply") {
      lines.push(line(item.key, "text", item.text, { replyId: item.id }))
      continue
    }
    if (item.kind === "blocked") {
      lines.push(line(item.key, "error", "! Waiting for you"))
      continue
    }
    const { step } = item
    switch (step.kind) {
      case "tool": {
        const summary = inputSummary(step.input)
        const call = line(item.key, "tool", summary === "" ? `● ${step.name}` : `● ${step.name}  ${summary}`, { indent: step.helper === null ? 0 : 1 })
        if (step.toolUseId !== null) calls.set(step.toolUseId, call)
        lines.push(call)
        break
      }
      case "result": {
        const call = step.toolUseId === null ? undefined : calls.get(step.toolUseId)
        if (call !== undefined && call.output === null) {
          call.output = step.output
          call.error = step.error
        } else {
          lines.push(line(item.key, step.error ? "error" : "note", "  ⎿ result", { indent: step.helper === null ? 0 : 1, output: step.output, error: step.error }))
        }
        break
      }
      case "helper":
        lines.push(line(item.key, "helper", `↳ sub-agent "${oneLine(step.name)}"${step.running ? "" : " finished"}`, { output: step.summary === "" ? null : step.summary }))
        break
      case "permission": {
        const what = step.description === "" ? "" : `  ${oneLine(step.description)}`
        if (step.allowed) lines.push(line(item.key, "note", `✓ Allowed ${step.toolName}${what}`, { output: step.reason === "" ? null : step.reason }))
        else lines.push(line(item.key, "error", `✗ Denied ${step.toolName}${what}`, { output: step.reason === "" ? null : step.reason }))
        break
      }
      case "error":
        lines.push(line(item.key, "error", `✗ ${step.text}`))
        break
      case "sleep":
        lines.push(line(item.key, "note", `─ ${sleepSummary(step)}`))
        break
      case "usage": {
        const summary = usageSummary(step)
        const head = step.ok ? "─ Finished" : "─ Ended with an error"
        lines.push(line(item.key, step.ok ? "note" : "error", summary === "" ? head : `${head} · ${summary}`))
        break
      }
    }
  }
  return lines
}

// A long output shows its first lines until clicked.
export function foldOutput(text: string): { head: string; folded: boolean; hiddenLines: number } {
  if (!isLongOutput(text)) return { head: text, folded: false, hiddenLines: 0 }
  const shown = text.split("\n").slice(0, FOLD_LINES)
  const head = shown.join("\n")
  return { head: head.length > FOLD_CHARS ? `${head.slice(0, FOLD_CHARS)}…` : head, folded: true, hiddenLines: lineCount(text) - shown.length }
}

export function isAtBottom(view: { scrollTop: number; clientHeight: number; scrollHeight: number }): boolean {
  return view.scrollHeight - view.scrollTop - view.clientHeight <= BOTTOM_SLACK
}

function sameCursor(a: ScreenPage["start"], b: ScreenPage["start"]): boolean {
  return a.log === b.log && a.messages === b.messages
}

// Joins a page onto what is shown: newer ones after its end, older ones before its start. A page that no longer fits is dropped.
export function mergeScreen(shown: ScreenPage | null, page: ScreenPage, direction: "newer" | "older"): ScreenPage {
  if (shown === null) return page
  const known = new Set(shown.items.map((item) => item.key))
  const fresh = page.items.filter((item) => !known.has(item.key))
  if (direction === "newer") {
    if (!sameCursor(page.start, shown.end)) return shown
    return { ...shown, items: [...shown.items, ...fresh], end: page.end, later: page.later }
  }
  if (!sameCursor(page.end, shown.start)) return shown
  return { ...shown, items: [...fresh, ...shown.items], start: page.start, earlier: page.earlier }
}

const STATES: Record<Agent["status"], string> = { working: "working", idle: "idle", blocked: "waiting on you", done: "done", unknown: "unknown" }

// The bottom line: what the agent is doing, its model and how full its context is. waiting: a permission card is open for it.
export function screenStatus(agent: Agent | undefined, waiting: boolean): string {
  if (agent === undefined) return "ended"
  const state = agent.gone ? "ended" : waiting ? "waiting on you" : STATES[agent.status]
  const parts = [state]
  if (agent.model !== null) parts.push(agent.model)
  const percent = agent.gone ? null : (agent.usage?.contextPercent ?? null)
  if (percent !== null) parts.push(`context ${Math.round(percent)}%`)
  return parts.join(" · ")
}
