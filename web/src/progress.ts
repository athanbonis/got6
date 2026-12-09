import { isWorking } from "./agentActivity.js"
import type { Agent, AgentHelper, AgentSteps, Message, Space } from "../../src/shared/types.js"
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
  // From the prompt that started the turn; null when that message is not loaded.
  startedAt: number | null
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

// Running jobs, and the finished ones: listed for an hour, then counted under "Done today".
// A finished job is an idle agent whose last reply is after its last prompt. The lead and ended agents are not jobs.
export function jobGroups(agents: readonly Agent[], messages: readonly Message[], kinds: Readonly<Record<string, string>>, now: number): JobGroups {
  const groups: JobGroups = { running: [], recent: [], today: [] }
  for (const agent of agents) {
    if (agent.gone || agent.deskLead === true) continue
    const prompt = latest(messages, agent.paneId, "prompt")
    const reply = latest(messages, agent.paneId, "reply")
    const base = { paneId: agent.paneId, workspaceId: agent.workspaceId, name: agent.name, kind: kindOptionLabel(kinds, agent.agentType), steps: agent.steps ?? null, helpers: agent.helpers ?? agent.subagents.map((type, i) => ({ id: `${i}:${type}`, task: type })) }
    if (agent.status === "working") {
      groups.running.push({ ...base, state: "running", startedAt: prompt, finishedAt: null })
      continue
    }
    if (reply === null || (prompt !== null && reply < prompt)) continue
    const job: ProgressJob = { ...base, state: "done", startedAt: prompt, finishedAt: reply }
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

// An agent card's progress bar: only a working agent (or one with running helpers) with a step list.
export function ringOf(agent: Pick<Agent, "status" | "steps"> & { subagents?: readonly unknown[] }): { percent: number; text: string } | null {
  if (!isWorking(agent) || !agent.steps) return null
  const percent = stepPercent(agent.steps)
  if (percent === null) return null
  const text = `${agent.steps.done}/${agent.steps.total}${agent.steps.now ? ` · ${agent.steps.now}` : ""}`
  return { percent, text }
}
