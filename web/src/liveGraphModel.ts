import type { Decision } from "../../src/shared/leadDesk.js"
import { isWorking } from "./agentActivity.js"
import { ringOf } from "./progress.js"
import type { Agent, AgentHelper, PendingPermission, Space } from "../../src/shared/types.js"

// The Live graph's model and layout: pure, so the component only draws it.

export const STAGE_W = 1200
export const STAGE_H = 760
export const CENTRE = { x: 600, y: 360 }
// Each agent is a node: a small dot in a column at the node's inner edge, its name and status beside it. The whole node is the hit area.
export const NODE_W = 196
export const NODE_H = 46
// The dot's column width (also the smallest hit area) and the dot's centre from the node's top.
export const DOT_COL = 24
export const DOT_Y = 12
const COL_GAP = 20
const ROW_GAP = 8
// With zoom every space with agents is shown. The hard cap is for cost, not room: each agent is a node, a line, helper nodes and a
// drifting cluster in the DOM, and 36 spaces fill the three rings below; past that a "+N more" chip points to the list view.
export const MAX_SPACES = 36
const MAX_NODES = 6
// No red: red only means something needs the owner.
const PALETTE = ["amber", "blue", "teal", "plum", "olive", "slate"] as const

export type NodeState = "working" | "coordinating" | "waiting" | "idle"
// Which side of its dot a node's text sits: away from the lead, so a spoke never crosses it.
export type Side = "left" | "right"

export interface GraphAgent {
  paneId: string
  name: string
  state: NodeState
  // Lead messages still waiting for this agent.
  queued: number
  helpers: number
  // Running helpers with their task and model, for the satellite nodes.
  helperList: AgentHelper[]
  text: string
  // Steps done as a hairline under the text, with the current step; null without a step list.
  progress: { percent: number; text: string } | null
  // The node's top left.
  x: number
  y: number
  side: Side
}

export interface GraphSpace {
  id: string
  name: string
  topic: string
  tone: (typeof PALETTE)[number]
  // The label's centre.
  label: { x: number; y: number }
  agents: GraphAgent[]
  // Agents left out for room.
  hidden: number
  // Something here needs the owner.
  needsOwner: boolean
}

export interface Graph {
  spaces: GraphSpace[]
  hiddenSpaces: number
  // Cards or Allow/Deny waiting for the owner, anywhere.
  needsOwner: number
}

export interface GraphInput {
  spaces: readonly Space[]
  agents: readonly Agent[]
  asks: readonly PendingPermission[]
  decisions: readonly Decision[]
  deskId: string | null
  // When each space last had a message, in ms; spaces missing here count as quiet.
  activity?: ReadonlyMap<string, number>
}

export function stateText(state: NodeState, queued: number, helpers: number): string {
  switch (state) {
    case "waiting":
      return "waiting on you"
    case "coordinating":
      return "1 message queued"
    case "working":
      return helpers > 0 ? `working · ${helpers} helper${helpers === 1 ? "" : "s"}` : "working"
    case "idle":
      return "idle"
    default:
      state satisfies never
      return ""
  }
}

export function nodeState(agent: Pick<Agent, "status" | "leadQueued"> & { subagents?: readonly unknown[] }, needsOwner: boolean): NodeState {
  if (needsOwner || agent.status === "blocked") return "waiting"
  if (agent.leadQueued) return "coordinating"
  if (isWorking(agent)) return "working"
  return "idle"
}

function isOpen(decision: Decision): boolean {
  return decision.answer === null && decision.closed === undefined
}

// Where a block of n nodes goes: one or two columns, centred on the anchor and kept inside the stage.
export interface Bounds {
  minX: number
  minY: number
  maxX: number
  maxY: number
}
const STAGE_BOUNDS: Bounds = { minX: 12, minY: 12, maxX: STAGE_W - 12, maxY: STAGE_H - 12 }
const WORLD_BOUNDS: Bounds = { minX: -Infinity, minY: -Infinity, maxX: Infinity, maxY: Infinity }

export function place(anchor: { x: number; y: number }, n: number, bounds: Bounds = STAGE_BOUNDS): { x: number; y: number }[] {
  const cols = n > 3 ? 2 : 1
  const rows = Math.ceil(n / cols)
  const width = cols * NODE_W + (cols - 1) * COL_GAP
  const height = rows * NODE_H + (rows - 1) * ROW_GAP
  const left = Math.min(bounds.maxX - width, Math.max(bounds.minX, anchor.x - width / 2))
  const top = Math.min(bounds.maxY - height, Math.max(bounds.minY, anchor.y - height / 2))
  return Array.from({ length: n }, (_, i) => ({ x: left + (i % cols) * (NODE_W + COL_GAP), y: top + Math.floor(i / cols) * (NODE_H + ROW_GAP) }))
}

// Clusters sit round an ellipse, the first at the top, clockwise. Past 8 they fill a second and a third ellipse, outside the stage.
const RINGS = [
  { cap: 8, rx: 430, ry: 270 },
  { cap: 12, rx: 1000, ry: 640 },
  { cap: 16, rx: 1600, ry: 1000 },
] as const
export function anchors(n: number): { x: number; y: number }[] {
  const out: { x: number; y: number }[] = []
  let start = 0
  for (const ring of RINGS) {
    const count = Math.min(ring.cap, n - start)
    if (count <= 0) break
    // A ring that is not full spreads its spaces over the whole ellipse.
    for (let i = 0; i < count; i++) {
      const angle = -Math.PI / 2 + (i / count) * 2 * Math.PI
      out.push({ x: CENTRE.x + Math.cos(angle) * ring.rx, y: CENTRE.y + Math.sin(angle) * ring.ry })
    }
    start += count
  }
  return out
}
// Nodes of outer rings may sit outside the stage; the first ring stays on it.
export function boundsFor(index: number): Bounds {
  return index < RINGS[0].cap ? STAGE_BOUNDS : WORLD_BOUNDS
}

// One short line for a space's topic: pieces split on " · ", the long ones (a repo name) dropped, about 26 characters in all.
export const TOPIC_MAX = 26
export function topicLine(topic: string): string {
  const flat = topic.replace(/\s+/g, " ").trim()
  if (flat === "") return ""
  const pieces = flat.split(" · ").filter((piece) => piece !== "")
  const short = pieces.filter((piece) => Array.from(piece).length <= 16)
  const kept: string[] = []
  for (const piece of short.length > 0 ? short : pieces.slice(0, 1)) {
    if (Array.from([...kept, piece].join(" · ")).length > TOPIC_MAX) break
    kept.push(piece)
  }
  const line = kept.length > 0 ? kept.join(" · ") : (pieces[0] ?? flat)
  const chars = Array.from(line)
  return chars.length > TOPIC_MAX ? `${chars.slice(0, TOPIC_MAX - 1).join("")}…` : line
}

// Text sits on the outer side: left of the dot for spaces left of the lead, else right of it.
export function textSide(anchor: { x: number }): Side {
  return anchor.x < CENTRE.x - 1 ? "left" : "right"
}

// Where a space's label goes: above its block, or below it when the block is too near the top for the label.
export function labelY(top: number, bottom: number, bounds: Bounds = { minX: 0, minY: 0, maxX: STAGE_W, maxY: STAGE_H }): number {
  if (top - 40 >= bounds.minY + 4) return top - 40
  return bottom + 8 + 30 <= bounds.maxY ? bottom + 8 : bounds.minY + 4
}

// Which spaces the graph shows: the ones that need the owner or work first, then by latest activity; the rest are cut.
export function pickSpaces<T extends { id: string }>(spaces: readonly T[], rank: (space: T) => { needs: boolean; working: boolean; at: number }, max = MAX_SPACES): { used: T[]; cut: number } {
  const ranked = spaces.map((space, index) => ({ space, index, ...rank(space) }))
  ranked.sort((a, b) => Number(b.needs) - Number(a.needs) || Number(b.working) - Number(a.working) || b.at - a.at || a.index - b.index)
  const keep = new Set(ranked.slice(0, max).map((item) => item.space.id))
  // Placement keeps the spaces' own order, so a node does not jump when the ranking shifts.
  return { used: spaces.filter((space) => keep.has(space.id)), cut: Math.max(0, spaces.length - max) }
}

// When each space last had a message, in ms.
export function lastActivity(messages: readonly { workspaceId: string; at: string }[]): Map<string, number> {
  const latest = new Map<string, number>()
  for (const message of messages) {
    const at = Date.parse(message.at)
    if (Number.isFinite(at) && at > (latest.get(message.workspaceId) ?? 0)) latest.set(message.workspaceId, at)
  }
  return latest
}

// Helpers with details when the server sent them; else bare ones from the types list.
function helperListOf(agent: Agent): AgentHelper[] {
  return agent.helpers ?? agent.subagents.map((type, i) => ({ id: `${i}:${type}`, task: type, type }))
}

// What the graph and the phone's list both say about an agent.
export type AgentFacts = Omit<GraphAgent, "x" | "y" | "side">

export interface GraphFacts {
  // Spaces with agents, in their own order; the desk is left out.
  shown: Space[]
  agentsOf: (spaceId: string) => Agent[]
  factsOf: (agent: Agent) => AgentFacts
  decisionSpaces: ReadonlySet<string>
  needsIn: (spaceId: string) => boolean
  // Cards or Allow/Deny waiting for the owner, anywhere.
  needsOwner: number
}

export function graphFacts(input: GraphInput): GraphFacts {
  const askPanes = new Set(input.asks.map((ask) => ask.paneId))
  const open = input.decisions.filter(isOpen)
  const decisionPanes = new Set(open.flatMap((decision) => (decision.about.paneId === null ? [] : [decision.about.paneId])))
  const decisionSpaces = new Set(open.flatMap((decision) => (decision.about.workspaceId === null ? [] : [decision.about.workspaceId])))
  const agentsOf = (id: string): Agent[] => input.agents.filter((agent) => agent.workspaceId === id && !agent.deskLead && !agent.gone)
  const asksOwner = (agent: Agent): boolean => askPanes.has(agent.paneId) || decisionPanes.has(agent.paneId)
  return {
    shown: input.spaces.filter((space) => space.id !== input.deskId && agentsOf(space.id).length > 0),
    agentsOf,
    factsOf: (agent) => {
      const state = nodeState(agent, asksOwner(agent))
      const queued = agent.leadQueued ? 1 : 0
      const helpers = agent.subagents.length
      return { paneId: agent.paneId, name: agent.name, state, queued, helpers, helperList: helperListOf(agent), text: stateText(state, queued, helpers), progress: ringOf(agent) }
    },
    decisionSpaces,
    needsIn: (id) => decisionSpaces.has(id) || agentsOf(id).some((agent) => asksOwner(agent) || agent.status === "blocked"),
    needsOwner: open.length + input.asks.length,
  }
}

export function buildGraph(input: GraphInput): Graph {
  const { shown, agentsOf, factsOf, decisionSpaces, needsIn, needsOwner: waiting } = graphFacts(input)
  // Spaces without agents are left out; the rest are ranked, and only the top few are drawn.
  const { used, cut } = pickSpaces(shown, (space) => ({ needs: needsIn(space.id), working: agentsOf(space.id).some(isWorking), at: input.activity?.get(space.id) ?? 0 }))
  const spots = anchors(used.length)
  const spaces = used.map((space, index): GraphSpace => {
    const here = agentsOf(space.id)
    const list = here.slice(0, MAX_NODES)
    const spot = spots[index]
    const bounds = boundsFor(index)
    const spotsHere = place(spot, list.length, bounds)
    const side = textSide(spot)
    const agents = list.map((agent, i): GraphAgent => ({ ...factsOf(agent), x: spotsHere[i].x, y: spotsHere[i].y, side }))
    const top = agents.length === 0 ? spot.y : Math.min(...agents.map((agent) => agent.y))
    const left = agents.length === 0 ? spot.x : Math.min(...agents.map((agent) => agent.x))
    const right = agents.length === 0 ? spot.x : Math.max(...agents.map((agent) => agent.x)) + NODE_W
    // Above the block, unless that runs off the stage.
    const bottom = agents.length === 0 ? spot.y : Math.max(...agents.map((agent) => agent.y)) + NODE_H
    const label = { x: (left + right) / 2, y: labelY(top, bottom, bounds === STAGE_BOUNDS ? undefined : { minX: -Infinity, minY: -Infinity, maxX: Infinity, maxY: Infinity }) }
    const needsOwner = decisionSpaces.has(space.id) || agents.some((agent) => agent.state === "waiting")
    return { id: space.id, name: space.label, topic: topicLine(space.topic), tone: PALETTE[index % PALETTE.length], label, agents, hidden: here.length - list.length, needsOwner }
  })
  return { spaces, hiddenSpaces: cut, needsOwner: waiting }
}

// An agent's dot, where its spoke ends.
export function nodeDot(agent: Pick<GraphAgent, "x" | "y" | "side">): { x: number; y: number } {
  return { x: agent.side === "right" ? agent.x + DOT_COL / 2 : agent.x + NODE_W - DOT_COL / 2, y: agent.y + DOT_Y }
}

// The dot's square and the text's box of a node, for laying helpers out round the dot and clear of the text.
export function dotRect(agent: Pick<GraphAgent, "x" | "y" | "side">): { x: number; y: number; w: number; h: number } {
  const dot = nodeDot(agent)
  return { x: dot.x - DOT_COL / 2, y: dot.y - DOT_COL / 2, w: DOT_COL, h: DOT_COL }
}
export function textRect(agent: Pick<GraphAgent, "x" | "y" | "side">): { x: number; y: number; w: number; h: number } {
  return { x: agent.side === "right" ? agent.x + DOT_COL : agent.x, y: agent.y, w: NODE_W - DOT_COL, h: NODE_H }
}

// Spokes are gentle curves: the control point sits off the middle, always bending the same way round.
const BEND = 0.12
export function spokeControl(from: { x: number; y: number }, to: { x: number; y: number }): { x: number; y: number } {
  return { x: (from.x + to.x) / 2 + (to.y - from.y) * BEND, y: (from.y + to.y) / 2 - (to.x - from.x) * BEND }
}
export function spokePath(from: { x: number; y: number }, to: { x: number; y: number }): string {
  const c = spokeControl(from, to)
  const r = (n: number): number => Math.round(n * 10) / 10
  return `M${r(from.x)} ${r(from.y)} Q${r(c.x)} ${r(c.y)} ${r(to.x)} ${r(to.y)}`
}
// A point on the spoke, t from 0 (the lead) to 1 (the agent).
export function spokeAt(from: { x: number; y: number }, to: { x: number; y: number }, t: number): { x: number; y: number } {
  const c = spokeControl(from, to)
  const u = 1 - t
  return { x: u * u * from.x + 2 * u * t * c.x + t * t * to.x, y: u * u * from.y + 2 * u * t * c.y + t * t * to.y }
}

// A spoke's look: tinted when the agent needs the owner, dashed when idle, else a plain hairline.
export function spokeKind(state: NodeState): "needs" | "idle" | "live" {
  if (state === "waiting") return "needs"
  if (state === "idle") return "idle"
  return "live"
}

// The plain line under the lead: "3 working · 1 needs you".
export function summaryLine(graph: { spaces: readonly { agents: readonly Pick<GraphAgent, "state">[] }[]; needsOwner: number }): string {
  const agents = graph.spaces.flatMap((space) => space.agents)
  const working = agents.filter((agent) => agent.state === "working" || agent.state === "coordinating").length
  const parts: string[] = []
  if (working > 0) parts.push(`${working} working`)
  if (graph.needsOwner > 0) parts.push(`${graph.needsOwner} ${graph.needsOwner === 1 ? "needs" : "need"} you`)
  if (parts.length > 0) return parts.join(" · ")
  return agents.length > 0 ? "all quiet" : "no agents"
}
