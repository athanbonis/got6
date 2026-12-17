import { questionOf, isOpenDecision, type Decision } from "../../src/shared/leadDesk.js"
import { planPrUrl, type PlanState, type SpacePlan } from "../../src/shared/leadPlan.js"
import type { Agent, PendingFollowUp, PendingPermission, Space } from "../../src/shared/types.js"
import type { JobGroups, ProgressJob } from "./progress.js"
import { formatClock } from "./format.js"
import { minutesText, stepLabel } from "./progress.js"

// The Progress tab's other groups: the lead's plan, what is queued, what waits for the owner, what is done today.
// Pure, so the components only draw it.

export const prUrl = planPrUrl
export const runUrl = (repo: string, number: number): string => `https://github.com/${repo}/actions/runs/${number}`

// The space's GitHub repo ("owner/repo"): from the plan's PRs, then attached repos, then its links; null when none shows.
export function spaceRepo(space: Pick<Space, "plan" | "attachedRepos" | "links" | "autoLinks">): string | null {
  const planned = space.plan?.items.find((item) => item.pr !== undefined)?.pr?.repo
  if (planned !== undefined) return planned
  const attached = space.attachedRepos?.find((repo) => repo.github !== undefined)?.github
  if (attached !== undefined) return attached
  for (const link of [...space.links, ...(space.autoLinks ?? [])]) {
    const found = /^https:\/\/github\.com\/([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)\/(?:pull|issues|actions)\//.exec(link.url)
    if (found) return found[1] ?? null
  }
  return null
}

export type TextPart = { text: string; href?: string }

// A line with its "#12" (pull request or issue) and "run 5521" parts as links; one plain part when the repo is not known.
export function linkParts(text: string, repo: string | null): TextPart[] {
  if (repo === null) return [{ text }]
  const parts: TextPart[] = []
  let at = 0
  for (const found of text.matchAll(/(?<![\w/#])(?:#(\d{1,7})|\brun (\d{4,12}))\b/gi)) {
    const start = found.index ?? 0
    if (start > at) parts.push({ text: text.slice(at, start) })
    const pull = found[1]
    const run = found[2]
    if (pull !== undefined) parts.push({ text: `#${pull}`, href: prUrl(repo, Number(pull)) })
    else if (run !== undefined) parts.push({ text: found[0], href: runUrl(repo, Number(run)) })
    at = start + found[0].length
  }
  if (at < text.length) parts.push({ text: text.slice(at) })
  return parts.length === 0 ? [{ text }] : parts
}

export interface StepRow {
  key: string
  text: string
  state: PlanState
  // The first open step that is not waiting on another: where the plan is now.
  current: boolean
  href: string | null
  why: string | null
  // "~6 min"
  est: string | null
  result: { label: string; url: string | null } | null
  branch: string | null
  // The first earlier step it waits on that is not done or skipped yet; derived here, never stored.
  waitingOn: string | null
  // A gate step nothing else holds back: it needs the owner's OK.
  needsOk: boolean
  canUp: boolean
  canDown: boolean
}

const settled = (state: PlanState): boolean => state === "done" || state === "skipped"

// The plan as steps to draw: blocked and needs-OK worked out from `after` and `gate`. Empty without a plan.
export function stepRows(plan: SpacePlan | undefined): StepRow[] {
  if (plan === undefined) return []
  const waiting = (item: SpacePlan["items"][number]): string | null => (item.state === "open" ? ((item.after ?? []).find((name) => plan.items.some((other) => other.text === name && !settled(other.state))) ?? null) : null)
  const now = plan.items.findIndex((item) => item.state === "open" && waiting(item) === null)
  return plan.items.map((item, index) => {
    const waitingOn = waiting(item)
    return {
      key: `${index}:${item.text}`,
      text: item.text,
      state: item.state,
      current: index === now,
      href: item.pr ? prUrl(item.pr.repo, item.pr.number) : null,
      why: item.why ?? null,
      est: item.est === undefined || item.state !== "open" ? null : `~${item.est} min`,
      result: item.result ? { label: item.result.label, url: item.result.url ?? null } : null,
      branch: item.branch ?? null,
      waitingOn,
      needsOk: item.gate === true && item.state === "open" && waitingOn === null,
      canUp: index > 0,
      canDown: index < plan.items.length - 1,
    }
  })
}

export interface PlanSummary {
  done: number
  // Without skipped steps.
  total: number
  // The step in hand: "CI"; "your OK" when only a gate is left; null when nothing is open.
  now: string | null
  // "3/7 · now: CI"
  line: string
}

// The compact line for the space list.
export function planSummary(plan: SpacePlan | undefined): PlanSummary | null {
  if (plan === undefined || plan.items.length === 0) return null
  const rows = stepRows(plan)
  const done = rows.filter((row) => row.state === "done").length
  const total = rows.filter((row) => row.state !== "skipped").length
  const current = rows.find((row) => row.current)
  const now = current ? (current.needsOk ? `${current.text} (your OK)` : current.text) : (rows.find((row) => row.state === "open")?.text ?? null)
  return { done, total, now, line: now === null ? `${done}/${total} · done` : `${done}/${total} · now: ${now}` }
}

export interface QueuedRow {
  key: string
  to: string
  text: string
}

// The lead's messages held for this space's agents: "to <agent>: <text>", oldest first within an agent.
export function queuedRows(agents: readonly Agent[]): QueuedRow[] {
  return agents.flatMap((agent) => (agent.gone ? [] : (agent.leadQueue ?? []).map((item, index) => ({ key: `${agent.paneId}:${index}:${item.at}`, to: agent.name, text: item.text }))))
}

export interface FollowUpRow {
  key: string
  line: string
  held: boolean
}

export function followUpRows(followUps: readonly PendingFollowUp[] | undefined): FollowUpRow[] {
  return (followUps ?? []).map((item) => ({ key: item.id, line: item.line, held: item.held === true }))
}

export interface WaitingRow {
  key: string
  // "ask": an Allow / Deny ask in Messages; "card": a decision card on the Lead page.
  kind: "ask" | "card"
  who: string
  title: string
  action: "Answer" | "Review"
}

// What waits on the owner here: Allow / Deny asks of this space's agents (Review), and open cards about the space
// (Answer; Review when an option does something, such as a merge). Oldest first.
export function waitingRows(input: { spaceId: string; agents: readonly Pick<Agent, "paneId" | "name">[]; asks: readonly PendingPermission[]; decisions: readonly Decision[] }): WaitingRow[] {
  const asks = input.asks
    .filter((ask) => input.agents.some((agent) => agent.paneId === ask.paneId))
    .map((ask) => ({ at: ask.at, row: { key: `ask-${ask.id}`, kind: "ask" as const, who: input.agents.find((agent) => agent.paneId === ask.paneId)?.name ?? "An agent", title: ask.description === "" ? `use ${ask.toolName}` : `${ask.toolName}: ${ask.description}`, action: "Review" as const } }))
  const cards = input.decisions
    .filter((decision) => isOpenDecision(decision) && decision.options.length > 0 && decision.about.workspaceId === input.spaceId)
    .map((decision) => ({
      at: Date.parse(decision.bumpedAt ?? decision.at) || 0,
      row: { key: `card-${decision.id}`, kind: "card" as const, who: cardWho(decision), title: withoutWho(questionOf(decision), cardWho(decision)), action: decision.actions?.some((action) => action !== null) === true ? ("Review" as const) : ("Answer" as const) },
    }))
  return [...asks, ...cards].sort((a, b) => a.at - b.at).map((item) => item.row)
}

const cardWho = (decision: Decision): string => decision.about.agent ?? decision.raisedBy?.name ?? "Lead"

// The row already names who asks: "search-index asks: keep it?" -> "keep it?".
export function withoutWho(title: string, who: string): string {
  const lead = `${who} asks: `
  return title.toLowerCase().startsWith(lead.toLowerCase()) ? title.slice(lead.length) : title
}

export interface DoneRow {
  key: string
  // "14:20"
  time: string
  text: string
}

export const clock = (at: number): string => formatClock(new Date(at).toISOString())

function doneText(job: ProgressJob): string {
  const took = job.startedAt === null || job.finishedAt === null ? null : minutesText(job.finishedAt - job.startedAt)
  return [`${job.name} finished`, job.steps ? (job.steps.done >= job.steps.total ? `${job.steps.total} steps` : stepLabel(job.steps)) : null, took].filter((part) => part !== null).join(" · ")
}

// Finished jobs today, newest first.
export function doneRows(groups: Pick<JobGroups, "recent" | "today">): DoneRow[] {
  return [...groups.recent, ...groups.today]
    .filter((job) => job.finishedAt !== null)
    .sort((a, b) => (b.finishedAt ?? 0) - (a.finishedAt ?? 0))
    .map((job) => ({ key: job.paneId, time: clock(job.finishedAt ?? 0), text: doneText(job) }))
}

// A running row's short second line: steps, and "helpers working" while only they work.
export function jobMeta(job: ProgressJob): string {
  const parts: string[] = [job.kind]
  if (job.steps && job.steps.total > 0) parts.push(`${job.steps.done} of ${job.steps.total}`)
  if (job.helperWorking) parts.push("helpers working")
  return parts.join(" · ")
}

// What a refused plan action says; the plan is shown again from the server anyway.
export function planErrorText(code: string): string {
  if (code === "no_step" || code === "no_plan") return "The lead changed the plan. It shows again now."
  if (code === "not_open" || code === "not_skipped" || code === "not_gate") return "That step already changed."
  if (code === "network") return "No answer from Got6."
  return "Could not do that."
}

// What "Ask why" puts in the box to the lead.
export const whyText = (step: string): string => `Why ${step}?`
