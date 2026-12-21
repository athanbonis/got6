import { isWorking } from "./agentActivity.js"
import type { Agent, AgentHelper, AgentSteps, Message, Space, StepItem } from "../../src/shared/types.js"
import { kindOptionLabel } from "./agentKind.js"

// The Progress view's logic: pure, so the components only draw it. A job is an agent's current piece of work.

// Done jobs stay listed this long, then fold into "Done today".
export const DONE_LISTED_MS = 60 * 60 * 1000

export interface ProgressJob {
  paneId: string
  workspaceId: string
  name: string
  // "Claude", "Codex", ...
  kind: string
  state: "running" | "done"
  // From the first prompt of the job (see jobStart); null when that message is not loaded.
  startedAt: number | null
  // Running only because helpers still work: the agent's own turn is over.
  helperWorking: boolean
  finishedAt: number | null
  steps: AgentSteps | null
  helpers: readonly AgentHelper[]
}

export interface JobGroups {
  running: ProgressJob[]
  // Finished within the last hour, newest first.
  recent: ProgressJob[]
  // Finished earlier today, newest first.
  today: ProgressJob[]
}

function time(at: string): number | null {
  const value = Date.parse(at)
  return Number.isNaN(value) ? null : value
}

function sameDay(a: number, b: number): boolean {
  return new Date(a).toDateString() === new Date(b).toDateString()
}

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

function latest(messages: readonly Message[], paneId: string, kind: Message["kind"]): number | null {
  let at: number | null = null
  for (const message of messages) {
    if (message.paneId !== paneId || message.kind !== kind) continue
    if (message.kind === "prompt" && message.command === true) continue
    const stamp = time(message.at)
    if (stamp !== null && (at === null || stamp > at)) at = stamp
  }
  return at
}

// When the current job began: the first prompt after the last final reply (not interim: helpers were still running)
// that came before the latest prompt; with no such reply, the first prompt loaded. Later prompts in the same job
// (follow-ups while it worked, or while helpers ran) do not restart the clock. Null with no prompt.
export function jobStart(messages: readonly Message[], paneId: string): number | null {
  const prompts: number[] = []
  const finals: number[] = []
  for (const message of messages) {
    if (message.paneId !== paneId) continue
    const stamp = time(message.at)
    if (stamp === null) continue
    if (message.kind === "prompt" && message.command !== true) prompts.push(stamp)
    else if (message.kind === "reply" && message.interim !== true) finals.push(stamp)
  }
  if (prompts.length === 0) return null
  const last = Math.max(...prompts)
  const before = finals.filter((at) => at < last)
  const from = before.length === 0 ? -Infinity : Math.max(...before)
  return Math.min(...prompts.filter((at) => at > from))
}

// Running jobs, and the finished ones: listed for an hour, then counted under "Done today".
// A job runs while the agent works or its helpers do. A finished job is an idle agent whose last reply is after its last prompt. The lead and ended agents are not jobs.
export function jobGroups(agents: readonly Agent[], messages: readonly Message[], kinds: Readonly<Record<string, string>>, now: number): JobGroups {
  const groups: JobGroups = { running: [], recent: [], today: [] }
  for (const agent of agents) {
    if (agent.gone || agent.deskLead === true) continue
    const prompt = latest(messages, agent.paneId, "prompt")
    const started = jobStart(messages, agent.paneId)
    const reply = latest(messages, agent.paneId, "reply")
    const base = { paneId: agent.paneId, workspaceId: agent.workspaceId, name: agent.name, kind: kindOptionLabel(kinds, agent.agentType), steps: agent.steps ?? null, helpers: agent.helpers ?? agent.subagents.map((type, i) => ({ id: `${i}:${type}`, task: type })) }
    if (isWorking(agent)) {
      groups.running.push({ ...base, state: "running", startedAt: started, finishedAt: null, helperWorking: agent.status !== "working" })
      continue
    }
    if (reply === null || (prompt !== null && reply < prompt)) continue
    const job: ProgressJob = { ...base, state: "done", startedAt: started, finishedAt: reply, helperWorking: false }
    if (now - reply < DONE_LISTED_MS) groups.recent.push(job)
    else if (sameDay(reply, now)) groups.today.push(job)
  }
  const newest = (a: ProgressJob, b: ProgressJob): number => (b.finishedAt ?? 0) - (a.finishedAt ?? 0)
  groups.recent.sort(newest)
  groups.today.sort(newest)
  return groups
}

export function jobsOfSpace(groups: JobGroups, spaceId: string): JobGroups {
  const mine = (job: ProgressJob): boolean => job.workspaceId === spaceId
  return { running: groups.running.filter(mine), recent: groups.recent.filter(mine), today: groups.today.filter(mine) }
}

export function runningFor(job: ProgressJob, now: number): string | null {
  return job.startedAt === null ? null : minutesText(now - job.startedAt)
}

export function tookText(job: ProgressJob): string | null {
  return job.startedAt === null || job.finishedAt === null ? null : minutesText(job.finishedAt - job.startedAt)
}

export type ChipProgress = { kind: "percent"; percent: number } | { kind: "done" }

export interface OverviewChip {
  spaceId: string
  name: string
  progress: ChipProgress
}

// The Lead strip: a chip per space with a running job that has a step list. Its percent is the average over those
// jobs; all of them finished is a tick. Spaces with no listed job are left out.
export function overviewChips(spaces: readonly Space[], groups: JobGroups, deskId: string | null): OverviewChip[] {
  const chips: OverviewChip[] = []
  for (const space of spaces) {
    if (space.id === deskId) continue
    const running = groups.running.filter((job) => job.workspaceId === space.id)
    if (running.length === 0) continue
    const listed = running.flatMap((job) => (job.steps !== null && job.steps.total > 0 ? [job.steps] : []))
    if (listed.length === 0) continue
    const progress: ChipProgress = listed.every((steps) => steps.done >= steps.total)
      ? { kind: "done" }
      : { kind: "percent", percent: Math.round(listed.reduce((sum, steps) => sum + (stepPercent(steps) ?? 0), 0) / listed.length) }
    chips.push({ spaceId: space.id, name: space.label, progress })
  }
  return chips
}

export function chipText(progress: ChipProgress): string {
  switch (progress.kind) {
    case "percent":
      return `${progress.percent}%`
    case "done":
      return "✓"
    default:
      progress satisfies never
      return ""
  }
}

export interface OverviewRing {
  // How much of the ring is drawn, 0-100.
  fill: number
  text: string
  // For screen readers.
  label: string
  // The one space to open, or null for the list of spaces.
  spaceId: string | null
}

// Below this the gap in the ring still shows: only finished work closes it, also when rounding gives 100%.
const OPEN_RING_MAX = 97

// Phones: the strip's chips as one ring in the top bar. One space: its own progress. Several: how many, and the ring
// is their average, a finished one counting as 100.
export function overviewRing(chips: readonly OverviewChip[]): OverviewRing | null {
  if (chips.length === 0) return null
  const finished = chips.every((chip) => chip.progress.kind === "done")
  const average = Math.round(chips.reduce((sum, { progress }) => sum + (progress.kind === "percent" ? progress.percent : 100), 0) / chips.length)
  const fill = finished ? 100 : Math.min(OPEN_RING_MAX, average)
  if (chips.length === 1) {
    const [chip] = chips
    const text = chipText(chip.progress)
    return { fill, text, label: `Progress: ${chip.name}, ${finished ? "finished" : text}`, spaceId: chip.spaceId }
  }
  return { fill, text: String(chips.length), label: `Progress: ${chips.length} projects, ${finished ? "all finished" : `${Math.min(99, average)}% on average`}`, spaceId: null }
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
