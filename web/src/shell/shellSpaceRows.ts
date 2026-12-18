import type { Decision } from "../../../src/shared/leadDesk.js"
import type { Agent, AgentHelper, PendingPermission, Space } from "../../../src/shared/types.js"
import { isWorking } from "../agentActivity.js"
import { ringOf } from "../progress.js"
import { bigSize } from "./shellGeometry.js"

// What the Shell's spaces view says besides its layers: per space, its agents and who needs the owner. Pure.

export type AgentState = "working" | "coordinating" | "waiting" | "idle"

export interface AgentFacts {
  paneId: string
  name: string
  state: AgentState
  // Running helpers, with their task and model.
  helpers: number
  helperList: AgentHelper[]
  text: string
  // Steps done, with the current one; null without a step list.
  progress: { percent: number; text: string } | null
}

export function stateText(state: AgentState, queued: number, helpers: number): string {
  switch (state) {
    case "waiting":
      return "waiting on you"
    case "coordinating":
      return queued === 1 ? "1 message queued" : `${queued} messages queued`
    case "working":
      return helpers > 0 ? `working · ${helpers} helper${helpers === 1 ? "" : "s"}` : "working"
    case "idle":
      return "idle"
    default:
      state satisfies never
      return ""
  }
}

// The one rule for "working" in the Spaces view: its own turn or a helper runs, or the lead has coordinated work queued for it.
// The header, the row notes, the layer labels, the shell's busy state and its screen-reader line all count with this.
export function isWorkingState(state: AgentState): boolean {
  return state === "working" || state === "coordinating"
}

export function agentState(agent: Pick<Agent, "status" | "leadQueued"> & { subagents?: readonly unknown[] }, needsOwner: boolean): AgentState {
  if (needsOwner || agent.status === "blocked") return "waiting"
  if (agent.leadQueued) return "coordinating"
  if (isWorking(agent)) return "working"
  return "idle"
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

function isOpen(decision: Decision): boolean {
  return decision.answer === null && decision.closed === undefined
}

// Helpers with details when the server sent them; else bare ones from the types list.
function helperListOf(agent: Agent): AgentHelper[] {
  return agent.helpers ?? agent.subagents.map((type, i) => ({ id: `${i}:${type}`, task: type, type }))
}

export interface SpacesInput {
  spaces: readonly Space[]
  agents: readonly Agent[]
  asks: readonly PendingPermission[]
  decisions: readonly Decision[]
  deskId: string | null
}

export interface SpaceRow {
  id: string
  name: string
  topic: string
  needs: boolean
  // "2 working · 1 waiting on you"; "all quiet" with neither.
  text: string
  agents: AgentFacts[]
}

export interface SpaceRows {
  rows: SpaceRow[]
  // Cards or Allow / Deny waiting for the owner, anywhere.
  needsOwner: number
}

function rowText(agents: readonly AgentFacts[], needs: boolean): string {
  const waiting = agents.filter((agent) => agent.state === "waiting").length
  const working = agents.filter((agent) => isWorkingState(agent.state)).length
  const parts: string[] = []
  if (working > 0) parts.push(`${working} working`)
  if (waiting > 0) parts.push(`${waiting} waiting on you`)
  // Needed with no agent waiting: a decision about the space itself, worded as its layer label is.
  else if (needs) parts.push("decision waits")
  return parts.length > 0 ? parts.join(" · ") : "all quiet"
}

// Every space with agents (not the desk, the lead or gone agents), with every agent. Spaces that need the owner first, then those at work, else their own order, so rows move only when a state changes.
export function spaceRows(input: SpacesInput): SpaceRows {
  const askPanes = new Set(input.asks.map((ask) => ask.paneId))
  const open = input.decisions.filter(isOpen)
  const decisionPanes = new Set(open.flatMap((decision) => (decision.about.paneId === null ? [] : [decision.about.paneId])))
  const decisionSpaces = new Set(open.flatMap((decision) => (decision.about.workspaceId === null ? [] : [decision.about.workspaceId])))
  const asksOwner = (agent: Agent): boolean => askPanes.has(agent.paneId) || decisionPanes.has(agent.paneId)
  const factsOf = (agent: Agent): AgentFacts => {
    const state = agentState(agent, asksOwner(agent))
    const helpers = agent.subagents.length
    return { paneId: agent.paneId, name: agent.name, state, helpers, helperList: helperListOf(agent), text: stateText(state, agent.leadQueued ? 1 : 0, helpers), progress: ringOf(agent) }
  }
  const rows: SpaceRow[] = []
  for (const space of input.spaces) {
    if (space.id === input.deskId) continue
    const mine = input.agents.filter((agent) => agent.workspaceId === space.id && !agent.deskLead && !agent.gone)
    if (mine.length === 0) continue
    const needs = decisionSpaces.has(space.id) || mine.some((agent) => asksOwner(agent) || agent.status === "blocked")
    const agents = mine.map(factsOf)
    rows.push({ id: space.id, name: space.label, topic: topicLine(space.topic), needs, text: rowText(agents, needs), agents })
  }
  const rank = (row: SpaceRow): number => (row.needs ? 0 : row.agents.some((agent) => agent.state !== "idle") ? 1 : 2)
  const sorted = rows.map((row, index) => ({ row, index })).sort((a, b) => rank(a.row) - rank(b.row) || a.index - b.index)
  return { rows: sorted.map(({ row }) => row), needsOwner: open.length + input.asks.length }
}

// Working agents per space id, by the same rule as the header.
export function workingBySpace(view: SpaceRows): ReadonlyMap<string, number> {
  return new Map(view.rows.map((row) => [row.id, row.agents.filter((agent) => isWorkingState(agent.state)).length]))
}

// The plain line above the rows: "3 working · 1 needs you".
export function spacesSummary(view: SpaceRows): string {
  const agents = view.rows.flatMap((row) => row.agents)
  const working = agents.filter((agent) => isWorkingState(agent.state)).length
  const parts: string[] = []
  if (working > 0) parts.push(`${working} working`)
  if (view.needsOwner > 0) parts.push(`${view.needsOwner} ${view.needsOwner === 1 ? "needs" : "need"} you`)
  if (parts.length > 0) return parts.join(" · ")
  return agents.length > 0 ? "all quiet" : "no agents"
}

// An agent's one line: "scout · working · 2 helpers", with its step when it has a list.
export function agentLine(agent: AgentFacts): string {
  if (agent.progress === null) return agent.text
  return agent.text === "" ? agent.progress.text : `${agent.text} · ${agent.progress.text}`
}

// What the list under the drawing shows: the picked space with all its agents. With nothing picked, the spaces the header counts
// (those that need the owner or have work running), each with its waiting agents first, then its working ones; idle ones only when it has neither,
// and then without the word "idle": the row's note already says what waits.
export function visibleRows(view: SpaceRows, selectedId: string | null): SpaceRow[] {
  if (selectedId !== null) return view.rows.filter((row) => row.id === selectedId)
  return view.rows.flatMap((row) => {
    const waiting = row.agents.filter((agent) => agent.state === "waiting")
    const working = row.agents.filter((agent) => isWorkingState(agent.state))
    if (!row.needs && waiting.length + working.length === 0) return []
    if (waiting.length + working.length > 0) return [{ ...row, agents: [...waiting, ...working] }]
    return [{ ...row, agents: row.agents.map((agent) => (agent.state === "idle" ? { ...agent, text: "" } : agent)) }]
  })
}

// The drawing's canvas. A narrow box (a phone) sizes it from the width alone, so the layers and their labels,
// about 54% of the canvas, fill about 70% of the box; the canvas's empty edges may spill past it. Wider boxes fit it inside.
export function artSize(box: { w: number; h: number }): { w: number; h: number } {
  if (box.w <= 0) return { w: 0, h: 0 }
  if (box.w < 600) {
    const w = Math.round(Math.min(640, box.w * 1.3))
    return { w, h: Math.round(w * 0.7) }
  }
  return bigSize(Math.min(box.w - 24, box.h / 0.7), 640)
}

// The spaces view's drawing: whole, or open into its layers with maybe one picked.
export interface SpacesPick {
  open: boolean
  picked: string | null
}

export const SPACES_CLOSED: SpacesPick = { open: false, picked: null }

// A press on the drawing. Whole, it opens into layers. Open, a layer picks it (pressed again, unpicks) and a press off the layers closes it.
export function pressSpaces(now: SpacesPick, layer: string | null): SpacesPick {
  if (!now.open) return { open: true, picked: null }
  if (layer === null) return SPACES_CLOSED
  return { open: true, picked: layer === now.picked ? null : layer }
}

// A press on a named layer while the layers are open: the first picks it, a second on the picked one goes into its space. "more" is no space, so it only picks and unpicks.
export type LayerTap = { kind: "open"; spaceId: string } | { kind: "pick"; next: SpacesPick }

export function tapLayer(now: SpacesPick, layer: string | null): LayerTap {
  if (now.open && layer !== null && layer === now.picked && layer !== "more") return { kind: "open", spaceId: layer }
  return { kind: "pick", next: pressSpaces(now, layer) }
}

// The hint above a picked space's agents: its name, or none for "more" or when it has no rows.
export function openHint(layer: { id: string; label?: string | null } | undefined, rowCount: number): string | null {
  if (!layer || layer.id === "more" || rowCount === 0) return null
  return `Open ${layer.label ?? ""}`.trim()
}
