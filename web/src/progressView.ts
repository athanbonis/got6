import { questionOf, isOpenDecision, type Decision } from "../../src/shared/leadDesk.js"
import { gateUnblocked, planWaitsOn } from "../../src/shared/planGate.js"
import { planPrUrl, type PlanState, type SpacePlan } from "../../src/shared/leadPlan.js"
import type { Agent, FinishedJob, PendingFollowUp, PendingPermission, Space } from "../../src/shared/types.js"
import { formatClock } from "./format.js"
import { toPlainText } from "./richText.js"

// The lead's plan as rows, its one-line summary and the plan actions' texts; what is queued, what waits for the owner
// and what is done today. Pure, so the components only draw it.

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
}

// The plan as steps to draw: blocked and needs-OK worked out from `after` and `gate`. Empty without a plan.
export function stepRows(plan: SpacePlan | undefined): StepRow[] {
  if (plan === undefined) return []
  const waiting = (item: SpacePlan["items"][number]): string | null => planWaitsOn(plan, item)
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
      est: item.est === undefined || item.state !== "open" ? null : item.est,
      result: item.result ? { label: item.result.label, url: item.result.url ?? null } : null,
      branch: item.branch ?? null,
      waitingOn,
      needsOk: gateUnblocked(plan, item),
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
  // "ask": an Allow / Deny ask; "card": a decision card. Both sit in the deck.
  kind: "ask" | "card"
  who: string
  title: string
  action: "Answer" | "Review"
}

// What waits on the owner here: Allow / Deny asks of this space's agents (Review), and open cards about the space or
// one of its agents (Answer; Review when an option does something, such as a merge). Oldest first.
export function waitingRows(input: { spaceId: string; agents: readonly Pick<Agent, "paneId" | "name">[]; asks: readonly PendingPermission[]; decisions: readonly Decision[] }): WaitingRow[] {
  const mine = (pane: string | null | undefined): boolean => input.agents.some((agent) => agent.paneId === pane)
  const asks = input.asks
    .filter((ask) => mine(ask.paneId))
    .map((ask) => ({ at: ask.at, row: { key: `ask-${ask.id}`, kind: "ask" as const, who: input.agents.find((agent) => agent.paneId === ask.paneId)?.name ?? "An agent", title: ask.description === "" ? `use ${ask.toolName}` : `${ask.toolName}: ${ask.description}`, action: "Review" as const } }))
  const here = (decision: Decision): boolean => (decision.about.workspaceId === null ? mine(decision.about.paneId ?? decision.raisedBy?.paneId) : decision.about.workspaceId === input.spaceId)
  const cards = input.decisions
    .filter((decision) => isOpenDecision(decision) && decision.options.length > 0 && here(decision))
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
  // What was done, or "finished" when the agent never said.
  text: string
  who: string
}

export const clock = (at: number): string => formatClock(new Date(at).toISOString())

const MAX_DONE_TEXT = 90
// A first sentence shorter than this ("Done.") says too little alone.
const MIN_DONE_TEXT = 16

// The reply's first sentence as one short plain line; "" when it has no words.
export function doneText(said: string): string {
  const [first = "", ...more] = toPlainText(said)
    .split("\n")
    .map((part) => part.replace(/^[•\s]+/, "").replace(/\s+/g, " ").trim())
    .filter((part) => part !== "")
  // "# Done" on its own line leads into the next one.
  const line = first.length >= MIN_DONE_TEXT || more.length === 0 ? first : `${first}${/[.!?:]$/.test(first) ? "" : ":"} ${more.join(" ")}`
  let end = line.length
  for (const stop of line.matchAll(/[.!?](?=\s)/g)) {
    if (stop.index + 1 < MIN_DONE_TEXT) continue
    end = stop.index
    break
  }
  const sentence = line.slice(0, end).replace(/[.:]$/, "")
  if (sentence.length <= MAX_DONE_TEXT) return sentence
  const cut = sentence.slice(0, MAX_DONE_TEXT - 1)
  const space = cut.lastIndexOf(" ")
  return `${(space > MAX_DONE_TEXT / 2 ? cut.slice(0, space) : cut).trimEnd()}…`
}

// The space's jobs finished on this device's today, newest first. A done plan step names the job that ticked it: its
// agent's first one after the step began.
export function doneRows(space: Pick<Space, "finished" | "plan">, now: number): DoneRow[] {
  const today = new Date(now).toDateString()
  const jobs = (space.finished ?? []).filter((job) => new Date(job.at).toDateString() === today)
  const steps = new Map<string, string>()
  for (const item of space.plan?.items ?? []) {
    if (item.state !== "done" || item.agent === undefined) continue
    const job = jobs.findLast((one: FinishedJob) => one.paneId === item.agent && one.at >= item.at)
    if (job !== undefined && !steps.has(job.id)) steps.set(job.id, item.text)
  }
  return jobs.map((job) => ({ key: job.id, time: clock(Date.parse(job.at)), text: steps.get(job.id) ?? (doneText(job.said) || "finished"), who: job.name }))
}

// What a refused plan action says; the plan is shown again from the server anyway.
export function planErrorText(code: string): string {
  if (code === "no_step" || code === "no_plan") return "The lead changed the plan. It shows again now."
  if (code === "not_open" || code === "not_gate") return "That step already changed."
  if (code === "network") return "No answer from Got6."
  return "Could not do that."
}

export function finishErrorText(code: string): string {
  if (code === "at_work") return "Something started here just now, so it is not marked finished."
  if (code === "network") return "No answer from Got6."
  return "Could not save that."
}

// What "Ask why" puts in the box to the lead.
export const whyText = (step: string): string => `Why ${step}?`
