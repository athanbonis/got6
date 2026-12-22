import { isOpenDecision, type Decision } from "../../../src/shared/leadDesk.js"
import type { Agent, PendingPermission, Space } from "../../../src/shared/types.js"
import { stepRows } from "../progressView.js"
import { agentState, isWorkingState, type SpaceRows } from "../shell/shellSpaceRows.js"

// Project progress in the shell view: one mark per project round the drawing, and the parts a tapped mark opens. Pure.

export type MarkKind = "needs" | "stuck" | "running" | "idle"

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
}

export interface NextPart {
  key: string
  title: string
  // What it waits on: an earlier step, "your OK"; null when nothing holds it.
  waits: string | null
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
  // Done steps, in order, and the steps that count (skipped ones left out).
  done: string[]
  total: number
  now: NowPart[]
  next: NextPart[]
  // For a project with nothing running: "2 agents, idle".
  quiet: string
}

export interface ProgressInput {
  spaces: readonly Space[]
  agents: readonly Agent[]
  rows: SpaceRows
  asks: readonly PendingPermission[]
  decisions: readonly Decision[]
  deskId: string | null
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

function plural(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`
}

// One project's marks and parts. The plan's steps come first; agents at work on no open step are listed too.
function projectOf(space: Space, mine: readonly Agent[], needs: boolean, cards: number, asking: ReadonlySet<string>): ProjectProgress {
  const plan = space.plan
  const rows = stepRows(plan)
  const items = plan?.items ?? []
  const byPane = new Map(mine.map((agent) => [agent.paneId, agent]))
  const stateOf = (agent: Agent) => agentState(agent, asking.has(agent.paneId))
  const busy = (agent: Agent): boolean => stateOf(agent) !== "idle"
  const now: NowPart[] = []
  const next: NextPart[] = []
  const done: string[] = []
  const onStep = new Set<string>()
  rows.forEach((row, index) => {
    const item = items[index]
    const agent = item?.agent === undefined ? undefined : byPane.get(item.agent)
    const who = agent?.name ?? null
    if (row.state === "done") {
      done.push(row.text)
      return
    }
    if (row.state === "skipped") return
    if (row.state === "failed") {
      if (agent) onStep.add(agent.paneId)
      now.push({ key: row.key, title: row.text, who, state: "stuck", line: row.result?.label ?? row.why ?? "Failed", bar: null, gate: false })
      return
    }
    if (agent !== undefined && busy(agent)) {
      onStep.add(agent.paneId)
      const waiting = stateOf(agent) === "waiting"
      now.push({ key: row.key, title: row.text, who, state: waiting ? "ask" : "running", line: agentNow(agent, waiting), bar: waiting ? null : barOf(agent), gate: false })
      return
    }
    if (row.needsOk) {
      now.push({ key: row.key, title: row.text, who, state: "ask", line: row.why ?? "Needs your OK", bar: null, gate: true })
      return
    }
    next.push({ key: row.key, title: row.text, waits: row.waitingOn ?? (item?.gate === true ? "your OK" : null) })
  })
  for (const agent of mine) {
    if (onStep.has(agent.paneId) || !busy(agent)) continue
    const waiting = stateOf(agent) === "waiting"
    now.push({ key: `agent:${agent.paneId}`, title: agent.name, who: null, state: waiting ? "ask" : "running", line: agentNow(agent, waiting), bar: waiting ? null : barOf(agent), gate: false })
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
    hasPlan: rows.length > 0,
    done,
    total: rows.filter((row) => row.state !== "skipped").length,
    now,
    next,
    quiet: mine.length === 0 ? "No agents" : `${plural(mine.length, "agent", "agents")}, idle`,
  }
}

// Every project with an agent or a plan (not the desk's own), in the Spaces rows' order, then the rest in space order.
export function projectProgress(input: ProgressInput): ProjectProgress[] {
  const cards = cardsBySpace(input)
  const askPanes = new Set(input.asks.map((ask) => ask.paneId))
  const openDecisions = input.decisions.filter(isOpenDecision)
  for (const decision of openDecisions) if (decision.about.paneId !== null) askPanes.add(decision.about.paneId)
  const needsBy = new Map(input.rows.rows.map((row) => [row.id, row.needs]))
  const rank = new Map(input.rows.rows.map((row, index) => [row.id, index]))
  const out: ProjectProgress[] = []
  for (const space of input.spaces) {
    if (space.id === input.deskId || space.leadDesk === true) continue
    const mine = input.agents.filter((agent) => agent.workspaceId === space.id && agent.deskLead !== true && !agent.gone)
    if (mine.length === 0 && (space.plan?.items.length ?? 0) === 0) continue
    out.push(projectOf(space, mine, needsBy.get(space.id) ?? false, cards.get(space.id) ?? 0, askPanes))
  }
  const at = (project: ProjectProgress): number => rank.get(project.id) ?? Number.MAX_SAFE_INTEGER
  return out.map((project, index) => ({ project, index })).sort((a, b) => at(a.project) - at(b.project) || a.index - b.index).map(({ project }) => project)
}

// Marks round the drawing at most; past it the idle ones fold into one mark, then the least urgent.
export const MAX_MARKS = 6
const URGENCY: Record<MarkKind, number> = { needs: 0, stuck: 1, running: 2, idle: 3 }

export interface Marks {
  shown: ProjectProgress[]
  // Behind the one "+N" mark; empty when nothing folds.
  folded: ProjectProgress[]
  // "+3 idle", or "+4 more" when a busy one folds too; null when nothing folds.
  foldLabel: string | null
}

export function foldMarks(projects: readonly ProjectProgress[], max = MAX_MARKS): Marks {
  const byUrgency = projects.map((project, index) => ({ project, index })).sort((a, b) => URGENCY[a.project.kind] - URGENCY[b.project.kind] || a.index - b.index).map(({ project }) => project)
  if (projects.length <= max) return { shown: byUrgency, folded: [], foldLabel: null }
  const loud = byUrgency.filter((project) => project.kind !== "idle")
  const shown = loud.slice(0, max - 1)
  const folded = byUrgency.filter((project) => !shown.includes(project))
  const allIdle = folded.every((project) => project.kind === "idle")
  return { shown, folded, foldLabel: `+${folded.length} ${allIdle ? "idle" : "more"}` }
}

// A tap on a mark: a project that waits on the owner with a card goes straight to that card; anything else opens its panel.
export type MarkTap = { kind: "card"; spaceId: string } | { kind: "panel"; id: string }

export function markTap(project: Pick<ProjectProgress, "id" | "kind" | "cards">): MarkTap {
  return project.kind === "needs" && project.cards > 0 ? { kind: "card", spaceId: project.id } : { kind: "panel", id: project.id }
}

// Upper left, upper right, lower right, middle left, lower left, middle right: degrees round the drawing.
const SLOTS = [-140, -40, 40, 180, 140, 0]

export function markPlace(index: number, spot: Spot): { x: number; y: number; left: boolean } {
  const angle = ((SLOTS[index % SLOTS.length] ?? 0) * Math.PI) / 180
  const r = spot.r * 1.22
  return { x: spot.cx + r * Math.cos(angle), y: spot.cy + r * Math.sin(angle), left: Math.cos(angle) < 0 }
}

// The panel's header line: "Plan: 2 of 5 done", or "No plan · 1 agent".
export function panelMeta(project: ProjectProgress): string {
  if (project.hasPlan) return `Plan · ${project.done.length} of ${project.total} done`
  const agents = project.now.length
  return agents === 0 ? "No plan" : `No plan · ${plural(agents, "agent", "agents")}`
}

// The folded done steps as one line: "2 of 5 done · last: Move refunds"; null with none done.
export function doneLine(project: Pick<ProjectProgress, "done" | "total">): string | null {
  const last = project.done[project.done.length - 1]
  return last === undefined ? null : `${project.done.length} of ${project.total} done · last: ${last}`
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
