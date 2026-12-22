import { isWorking } from "./agentActivity.js"
import type { Agent, AgentSteps, StepItem } from "../../src/shared/types.js"

// Agents' progress for agent cards and the shell's project panel: pure.

// Whole percent of the steps done; null with no list.
export function stepPercent(steps: AgentSteps | null | undefined): number | null {
  if (!steps || steps.total <= 0) return null
  return Math.min(100, Math.max(0, Math.round((steps.done / steps.total) * 100)))
}

// The truth, whatever the bar does: "5 of 11 steps".
export function stepLabel(steps: AgentSteps): string {
  return `${steps.done} of ${steps.total} steps`
}

// "list grew from 8" when the list got longer since it was first written.
export function grewNote(steps: AgentSteps): string | null {
  return steps.grewFrom !== undefined && steps.grewFrom < steps.total ? `list grew from ${steps.grewFrom}` : null
}

export function minutesText(ms: number): string {
  const minutes = Math.max(0, Math.round(ms / 60_000))
  if (minutes < 1) return "under a minute"
  if (minutes < 60) return `${minutes} min`
  const hours = Math.floor(minutes / 60)
  const rest = minutes % 60
  return rest === 0 ? `${hours} h` : `${hours} h ${rest} min`
}

// An agent card's progress bar: only a working agent (or one with running helpers) with a step list.
export function ringOf(agent: Pick<Agent, "status" | "steps"> & { subagents?: readonly unknown[] }): { percent: number; text: string } | null {
  if (!isWorking(agent) || !agent.steps) return null
  const percent = stepPercent(agent.steps)
  if (percent === null) return null
  const text = `${agent.steps.done}/${agent.steps.total}${agent.steps.now ? ` · ${agent.steps.now}` : ""}`
  return { percent, text }
}

// Rows a running job shows before "Show N more".
export const CHECKLIST_ROWS = 6
// Finished steps kept above the current one.
const DONE_ABOVE = 2

export interface Checklist {
  rows: StepItem[]
  // Steps folded away; 0 when all show.
  hidden: number
}

// A running job's checklist: the current step (else the first open one) marked now, shown with a few finished steps
// above it and the next ones below; the rest fold unless open. Null when the agent sent only counts.
export function checklistOf(steps: AgentSteps | null, open: boolean): Checklist | null {
  if (!steps?.items || steps.items.length === 0) return null
  let at = steps.items.findIndex((item) => item.state === "now")
  if (at === -1) at = steps.items.findIndex((item) => item.state === "open")
  const items = steps.items.map((item, index): StepItem => (index === at ? { ...item, state: "now" } : item.state === "now" ? { ...item, state: "open" } : item))
  if (open || items.length <= CHECKLIST_ROWS) return { rows: items, hidden: 0 }
  const end = Math.min(items.length, Math.max(0, (at === -1 ? items.length : at) - DONE_ABOVE) + CHECKLIST_ROWS)
  const start = Math.max(0, end - CHECKLIST_ROWS)
  return { rows: items.slice(start, end), hidden: items.length - (end - start) }
}
