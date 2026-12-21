import { agentLine, openHint, type AgentState, type SpaceRows } from "../shell/shellSpaceRows.js"
import { opensSpace } from "./leadShellRings.js"

// What a pressed ring row shows under the rings: that space's agents and a way into it. Pure.

export interface DetailAgent {
  paneId: string
  name: string
  line: string
  state: AgentState
}

export interface DetailSpace {
  id: string
  name: string
  text: string
  needs: boolean
}

export type RingDetail =
  | { kind: "space"; spaceId: string; title: string; openLabel: string | null; agents: DetailAgent[]; empty: string }
  | { kind: "more"; title: string; spaces: DetailSpace[]; empty: string }

// ringIds: the spaces the rings name; the rest are folded into "more".
export function ringDetail(view: SpaceRows, id: string, ringIds: readonly string[], label: string): RingDetail {
  if (opensSpace(id) === "list") {
    const named = new Set(ringIds)
    const spaces = view.rows.filter((row) => !named.has(row.id)).map((row) => ({ id: row.id, name: row.name, text: row.text, needs: row.needs }))
    return { kind: "more", title: label, spaces, empty: "No other projects." }
  }
  const row = view.rows.find((one) => one.id === id)
  const agents = (row?.agents ?? []).map((agent) => ({ paneId: agent.paneId, name: agent.name, line: agentLine(agent), state: agent.state }))
  return { kind: "space", spaceId: id, title: row?.name ?? label, openLabel: openHint({ id, label: row?.name ?? label }, 1), agents, empty: "No agents here yet." }
}

// A press on a ring row: the first picks it, a second on the picked space goes in. "more" only picks and unpicks.
export type RingTap = { kind: "open"; spaceId: string } | { kind: "pick"; picked: string | null }

export function tapRing(picked: string | null, id: string): RingTap {
  if (picked === id) return opensSpace(id) === "space" ? { kind: "open", spaceId: id } : { kind: "pick", picked: null }
  return { kind: "pick", picked: id }
}

// The panel sits this far above the pane's bottom (over the Back pill) and is at most 240 px or 34% of the pane tall.
export const PANEL_LIFT = 74
const PANEL_AIR = 8

export function panelHeight(paneH: number): number {
  return Math.max(0, Math.min(240, Math.floor(paneH * 0.34)))
}

// How much of the pane's bottom the rings give up while the panel is open, so the panel never covers a row: the rings scroll above it.
export function detailRoom(paneH: number): number {
  return panelHeight(paneH) + PANEL_LIFT + PANEL_AIR
}
