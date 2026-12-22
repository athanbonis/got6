import { isOpenDecision, type Decision } from "../../../src/shared/leadDesk.js"
import { askingPanes } from "../../../src/shared/agentState.js"
import { waitingGates } from "../../../src/shared/planGate.js"
import { allMerged, asksFinished, isFinished } from "../../../src/shared/projectFinish.js"
import type { Agent, AgentSteps, PendingPermission, Space, SpacePr } from "../../../src/shared/types.js"
import { doneRows, followUpRows, queuedRows, spaceRepo, stepRows, waitingRows, type DoneRow, type FollowUpRow, type QueuedRow, type StepRow, type WaitingRow } from "../progressView.js"
import { agentState, isWorkingState, type SpaceRows } from "../shell/shellSpaceRows.js"

// Project progress in the shell view: one mark per project round the drawing, and the parts a tapped mark opens. Pure.

export type MarkKind = "needs" | "stuck" | "running" | "idle" | "unfinished"

export interface LinkOut {
  label: string
  url: string | null
}

// What a tap on a plan step adds under it.
export interface StepDetail {
  why: string | null
  est: string | null
  branch: string | null
  pr: LinkOut | null
  result: LinkOut | null
}

export interface DonePart {
  key: string
  title: string
  detail: StepDetail | null
}

// One running, stuck or waiting part: a plan step or an agent.
export interface NowPart {
  key: string
  title: string
  // The agent on it, when the title is a step.
  who: string | null
  state: "running" | "ask" | "stuck"
  // What it does now, or why it stopped.
  line: string | null
  // Only from a step list the agent wrote; never made up.
  bar: { n: number; of: number } | null
  // A plan step waiting on the owner's OK: Approve, Not now and Ask why act on it (by its text, the title).
  gate: boolean
  // Null when the step holds nothing more than the row says, and for an agent on no step.
  detail: StepDetail | null
  // The running agent's own step list, only when it wrote the steps out.
  steps: AgentSteps | null
}

export interface NextPart {
  key: string
  title: string
  // What it waits on: an earlier step, "your OK"; null when nothing holds it.
  waits: string | null
  detail: StepDetail | null
}

// What an unfinished project (no agent, plan or follow-up) has left.
export interface Left {
  prs: SpacePr[]
  merged: boolean
  // Show "Finished?" with Finished and Keep; else a small "Mark as finished".
  ask: boolean
}

export interface ProjectProgress {
  id: string
  name: string
  kind: MarkKind
  // Under the name on the mark: "2 for you", "stuck", "3 running", "idle".
  short: string
  // Cards and asks in the deck about this project.
  cards: number
  hasPlan: boolean
  // The repo "#12" and "run 5521" in a row link to.
  repo: string | null
  // Done steps, in order, and the steps that count (skipped ones left out).
  done: DonePart[]
  total: number
  now: NowPart[]
  next: NextPart[]
  // The lead's messages held for its agents, and follow-ups.
  queued: QueuedRow[]
  followUps: FollowUpRow[]
  // Asks and open cards that wait on the owner here.
  waiting: WaitingRow[]
  // Jobs finished here today, newest first, by agents gone since too.
  doneToday: DoneRow[]
  // For a project with nothing running: "2 agents, idle".
  quiet: string
  // Null for a project with an agent, a plan or a follow-up.
  left: Left | null
}

export interface ProgressInput {
  spaces: readonly Space[]
  agents: readonly Agent[]
  rows: SpaceRows
  asks: readonly PendingPermission[]
  decisions: readonly Decision[]
  deskId: string | null
  now: number
}

// Cards in the deck per project: open decisions about it or one of its agents, and its agents' asks.
export function cardsBySpace(input: Pick<ProgressInput, "agents" | "asks" | "decisions">): Map<string, number> {
  const spaceOf = new Map(input.agents.map((agent) => [agent.paneId, agent.workspaceId]))
  const counts = new Map<string, number>()
  const add = (id: string | null | undefined): void => {
    if (id !== null && id !== undefined) counts.set(id, (counts.get(id) ?? 0) + 1)
  }
  for (const ask of input.asks) add(spaceOf.get(ask.paneId))
  for (const decision of input.decisions) {
    if (!isOpenDecision(decision)) continue
    const pane = decision.about.paneId ?? decision.raisedBy?.paneId ?? null
    add(decision.about.workspaceId ?? (pane === null ? null : spaceOf.get(pane)))
  }
  return counts
}

// What the agent does now, from what it reports; null when it says nothing more than its state.
export function agentNow(agent: Agent, waiting: boolean): string | null {
  if (waiting) return "Waits on you"
  if (agent.limitWait !== undefined) return "Paused at its usage limit"
  if (agent.queued !== undefined) return `Waits for a free slot: ${agent.queued.command}`
  if (agent.steps?.now !== undefined && agent.steps.now !== "") return agent.steps.now
  const helper = (agent.helpers ?? []).find((one) => one.task !== undefined && one.task !== "")
  if (helper?.task !== undefined) return `Helper: ${helper.task}`
  if (agent.leadQueued !== undefined) return "A message from the lead waits for it"
  return null
}

function barOf(agent: Agent): NowPart["bar"] {
  const steps = agent.steps
  return steps !== undefined && steps.total > 0 ? { n: Math.min(steps.done, steps.total), of: steps.total } : null
}

function checklistSteps(agent: Agent): AgentSteps | null {
  return (agent.steps?.items?.length ?? 0) > 0 ? (agent.steps ?? null) : null
}

// A step's details, without what the row already says in `line`; null when nothing is left.
export function stepDetail(row: StepRow, line: string | null = null): StepDetail | null {
  const detail: StepDetail = {
    why: row.why === line ? null : row.why,
    est: row.est,
    branch: row.branch,
    pr: row.href === null ? null : { label: row.href.replace(/^.*github\.com\//, ""), url: row.href },
    result: row.result === null || (row.result.label === line && row.result.url === null) ? null : row.result,
  }
  return Object.values(detail).some((value) => value !== null) ? detail : null
}

function plural(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`
}

// One project's marks and parts. The plan's steps come first; agents at work on no open step are listed too.
function projectOf(space: Space, mine: readonly Agent[], input: ProgressInput, needs: boolean, cards: number, asking: ReadonlySet<string>): ProjectProgress {
  const plan = space.plan
  const rows = stepRows(plan)
  const items = plan?.items ?? []
  const byPane = new Map(mine.map((agent) => [agent.paneId, agent]))
  const stateOf = (agent: Agent) => agentState(agent, asking.has(agent.paneId))
  const busy = (agent: Agent): boolean => stateOf(agent) !== "idle"
  const gates = new Set(plan === undefined ? [] : waitingGates(plan, (paneId) => {
    const agent = byPane.get(paneId)
    return agent !== undefined && busy(agent)
  }))
  const now: NowPart[] = []
  const next: NextPart[] = []
  const done: DonePart[] = []
  const onStep = new Set<string>()
  rows.forEach((row, index) => {
    const item = items[index]
    const agent = item?.agent === undefined ? undefined : byPane.get(item.agent)
    const who = agent?.name ?? null
    if (row.state === "done") {
      done.push({ key: row.key, title: row.text, detail: stepDetail(row) })
      return
    }
    if (row.state === "skipped") return
    if (row.state === "failed") {
      if (agent) onStep.add(agent.paneId)
      const line = row.result?.label ?? row.why ?? "Failed"
      now.push({ key: row.key, title: row.text, who, state: "stuck", line, bar: null, gate: false, detail: stepDetail(row, line), steps: null })
      return
    }
    if (agent !== undefined && busy(agent)) {
      onStep.add(agent.paneId)
      const waiting = stateOf(agent) === "waiting"
      const line = agentNow(agent, waiting)
      now.push({ key: row.key, title: row.text, who, state: waiting ? "ask" : "running", line, bar: waiting ? null : barOf(agent), gate: false, detail: stepDetail(row, line), steps: checklistSteps(agent) })
      return
    }
    if (item !== undefined && gates.has(item)) {
      const line = row.why ?? "Needs your OK"
      now.push({ key: row.key, title: row.text, who, state: "ask", line, bar: null, gate: true, detail: stepDetail(row, line), steps: null })
      return
    }
    next.push({ key: row.key, title: row.text, waits: row.waitingOn ?? (item?.gate === true ? "your OK" : null), detail: stepDetail(row) })
  })
  for (const agent of mine) {
    if (onStep.has(agent.paneId) || !busy(agent)) continue
    const waiting = stateOf(agent) === "waiting"
    now.push({ key: `agent:${agent.paneId}`, title: agent.name, who: null, state: waiting ? "ask" : "running", line: agentNow(agent, waiting), bar: waiting ? null : barOf(agent), gate: false, detail: null, steps: checklistSteps(agent) })
  }
  // Stuck first, then what needs the owner, then what runs; each in plan order.
  const order = { stuck: 0, ask: 1, running: 2 } as const
  now.sort((a, b) => order[a.state] - order[b.state])
  const working = mine.filter((agent) => isWorkingState(stateOf(agent))).length
  const stuck = now.some((part) => part.state === "stuck")
  const gate = now.some((part) => part.gate)
  const kind: MarkKind = needs || cards > 0 || gate ? "needs" : stuck ? "stuck" : working > 0 ? "running" : "idle"
  const short = kind === "needs" ? (cards > 0 ? `${cards} for you` : "needs you") : kind === "stuck" ? "stuck" : kind === "running" ? `${working} running` : "idle"
  return {
    id: space.id,
    name: space.label,
    kind,
    short,
    cards,
    repo: spaceRepo(space),
    queued: queuedRows(mine),
    followUps: followUpRows(space.followUps),
    waiting: waitingRows({ spaceId: space.id, agents: mine, asks: input.asks, decisions: input.decisions }),
    doneToday: doneRows(space, input.now),
    hasPlan: rows.length > 0,
    done,
    total: rows.filter((row) => row.state !== "skipped").length,
    now,
    next,
    quiet: mine.length === 0 ? "No agents" : `${plural(mine.length, "agent", "agents")}, idle`,
    left: null,
  }
}

// How an unfinished project's PRs read under its name: "4 PRs to review", "PR in draft", "finished?".
export function leftShort(left: Left): string {
  const open = left.prs.filter((pr) => pr.state !== "merged")
  if (left.ask) return "finished?"
  if (left.merged) return "all merged"
  if (open.length === 0) return "no agents"
  const prs = open.length === 1 ? "PR" : `${open.length} PRs`
  if (open.every((pr) => pr.state === "review")) return `${prs} to review`
  if (open.every((pr) => pr.state === "draft")) return `${prs} in draft`
  if (open.every((pr) => pr.state === "approved")) return `${prs} approved`
  return `${prs} open`
}

function unfinished(space: Space, project: ProjectProgress): ProjectProgress {
  const prs = space.prs ?? []
  const left = { prs, merged: allMerged(prs), ask: asksFinished(prs, space.finish) }
  const short = leftShort(left)
  return { ...project, kind: "unfinished", short, quiet: short, left }
}

// Every project (not the desk's own) until the owner marks it finished, in the Spaces rows' order, then the rest in space order.
export function projectProgress(input: ProgressInput): ProjectProgress[] {
  const cards = cardsBySpace(input)
  const askPanes = askingPanes(input.asks, input.decisions)
  const needsBy = new Map(input.rows.rows.map((row) => [row.id, row.needs]))
  const rank = new Map(input.rows.rows.map((row, index) => [row.id, index]))
  const out: ProjectProgress[] = []
  for (const space of input.spaces) {
    if (space.id === input.deskId || space.leadDesk === true) continue
    const mine = input.agents.filter((agent) => agent.workspaceId === space.id && agent.deskLead !== true && !agent.gone)
    const project = projectOf(space, mine, input, needsBy.get(space.id) ?? false, cards.get(space.id) ?? 0, askPanes)
    const empty = mine.length === 0 && (space.plan?.items.length ?? 0) === 0 && (space.followUps?.length ?? 0) === 0
    // A card about it still shows, whatever else it has.
    if (!empty || project.kind !== "idle") out.push(project)
    else if (!isFinished(space.prs ?? [], space.finish)) out.push(unfinished(space, project))
  }
  const at = (project: ProjectProgress): number => rank.get(project.id) ?? Number.MAX_SAFE_INTEGER
  return out.map((project, index) => ({ project, index })).sort((a, b) => at(a.project) - at(b.project) || a.index - b.index).map(({ project }) => project)
}

// Marks round the drawing at most; past it the least urgent fold into one more mark.
export const MAX_MARKS = 6
export const MAX_MARKS_WIDE = 10
const URGENCY: Record<MarkKind, number> = { needs: 0, stuck: 1, running: 2, idle: 3, unfinished: 4 }

export interface Marks {
  shown: ProjectProgress[]
  // Behind the one "+N" mark; empty when nothing folds.
  folded: ProjectProgress[]
  // "+5 unfinished", "+3 idle", or "+4 more" when they differ; null when nothing folds.
  foldLabel: string | null
}

export function foldMarks(projects: readonly ProjectProgress[], max = MAX_MARKS): Marks {
  const byUrgency = projects.map((project, index) => ({ project, index })).sort((a, b) => URGENCY[a.project.kind] - URGENCY[b.project.kind] || a.index - b.index).map(({ project }) => project)
  if (projects.length <= max) return { shown: byUrgency, folded: [], foldLabel: null }
  const folded = byUrgency.slice(max)
  const all = (kind: MarkKind): boolean => folded.every((project) => project.kind === kind)
  return { shown: byUrgency.slice(0, max), folded, foldLabel: `+${folded.length} ${all("unfinished") ? "unfinished" : all("idle") ? "idle" : "more"}` }
}

// A tap on a mark: a project that waits on the owner with a card goes straight to that card, and a second tap on it
// (jumped: the project the last tap did that for) opens its panel; anything else opens its panel.
export type MarkTap = { kind: "card"; spaceId: string } | { kind: "panel"; id: string }

export function markTap(project: Pick<ProjectProgress, "id" | "kind" | "cards">, jumped: string | null = null): MarkTap {
  return project.kind === "needs" && project.cards > 0 && jumped !== project.id ? { kind: "card", spaceId: project.id } : { kind: "panel", id: project.id }
}

// Upper left, upper right, lower right, middle left, lower left, middle right: degrees round the drawing.
const SLOTS = [-140, -40, 40, 180, 140, 0]

// More than six marks: rows down both sides, the most urgent on top, each row following the drawing's edge.
const ROW = 46
// The words are about 32 px tall: their nearest edge stays outside the ring.
const HALF_WORDS = 16

function rowPlace(index: number, count: number, spot: Spot): { x: number; y: number; left: boolean } {
  const rows = Math.ceil(count / 2)
  const ring = spot.r * 1.22
  const pitch = Math.max(ROW, (1.7 * ring) / (rows - 1))
  const dy = (Math.floor(index / 2) - (rows - 1) / 2) * pitch
  const near = Math.max(0, Math.abs(dy) - HALF_WORDS)
  const x = Math.max(ring * 0.35, Math.sqrt(Math.max(0, ring * ring - near * near)))
  const left = index % 2 === 0
  return { x: spot.cx + (left ? -x : x), y: spot.cy + dy, left }
}

export function markPlace(index: number, spot: Spot, count = 0): { x: number; y: number; left: boolean } {
  if (count > SLOTS.length) return rowPlace(index, count, spot)
  const angle = ((SLOTS[index % SLOTS.length] ?? 0) * Math.PI) / 180
  const r = spot.r * 1.22
  return { x: spot.cx + r * Math.cos(angle), y: spot.cy + r * Math.sin(angle), left: Math.cos(angle) < 0 }
}

// How far a mark drifts from its place, px each way. What needs the owner, and what is stuck, stays still.
const DRIFT: Record<MarkKind, number> = { needs: 0, stuck: 0, running: 6, idle: 2, unfinished: 2 }

export interface Drift {
  px: number
  // Seconds for one pass, sideways and up-down, and how far in each starts.
  x: number
  y: number
  fromX: number
  fromY: number
}

// Null: the mark stays still. Each place has its own two periods, so no two marks move together.
export function markDrift(kind: MarkKind, index: number): Drift | null {
  const px = DRIFT[kind]
  if (px === 0) return null
  const tenth = (n: number): number => Math.round(n * 10) / 10
  return { px, x: tenth(7 + ((index * 2.3) % 5.9)), y: tenth(8.3 + ((index * 3.1) % 4.7)), fromX: tenth((index * 3.7) % 11), fromY: tenth(((index * 5.3) % 13) + 2) }
}

// The panel's header line: "Plan: 2 of 5 done", or "No plan · 1 agent".
export function panelMeta(project: ProjectProgress): string {
  if (project.left !== null) return leftMeta(project.left)
  if (project.hasPlan) return `Plan · ${project.done.length} of ${project.total} done`
  const agents = project.now.length
  return agents === 0 ? "No plan" : `No plan · ${plural(agents, "agent", "agents")}`
}

// "2 PRs open", "3 of 3 PRs merged", "No open PRs".
function leftMeta({ prs, merged }: Left): string {
  if (merged) return `${prs.length} of ${prs.length} PRs merged`
  const open = prs.filter((pr) => pr.state !== "merged").length
  return open === 0 ? "No open PRs" : `${plural(open, "PR", "PRs")} open`
}

// The folded done steps as one line: "2 of 5 done · last: Move refunds"; null with none done.
export function doneLine(project: Pick<ProjectProgress, "done" | "total">): string | null {
  const last = project.done[project.done.length - 1]
  return last === undefined ? null : `${project.done.length} of ${project.total} done · last: ${last.title}`
}

export interface Spot {
  cx: number
  cy: number
  r: number
}

// Where the drawing is in the frame (centre and the shell's radius), so the marks follow it as it shrinks above the cards or a panel.
export function drawingSpot(box: { w: number; h: number }, size: { w: number; h: number }, fit: { scale: number; shift: number } | null): Spot {
  const scale = fit?.scale ?? 1
  return { cx: box.w / 2, cy: box.h / 2 + (fit?.shift ?? 0), r: 220 * Math.min(size.w / 800, size.h / 560) * scale }
}
