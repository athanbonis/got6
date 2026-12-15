import type { NodeState } from "./liveGraphModel.js"

// Ambient motion of the live graph: pure decisions, no DOM.

// Animations run only when wanted, the tab shows and the owner has not asked for less motion.
export function motionRunning(input: { moving: boolean; hidden: boolean; reduceMotion: boolean }): boolean {
  return input.moving && !input.hidden && !input.reduceMotion
}

// Agents whose line carries a steady trickle of dots.
export function flowingPanes(agents: readonly { paneId: string; state: NodeState }[]): string[] {
  return agents.filter((agent) => agent.state === "working" || agent.state === "coordinating").map((agent) => agent.paneId)
}

// The faint background needs no 60 fps: its frame loop runs at about this rate (its CSS drift is stepped to match, see liveGraph.css).
export const BACKGROUND_FPS = 24

// Whether this animation frame should draw. Only the background is held back; others draw on every frame.
export function frameDue(variant: "full" | "mini" | "background", now: number, last: number): boolean {
  return variant !== "background" || now - last >= 1000 / BACKGROUND_FPS - 2
}

export const AMBIENT_MS = 2000
// Behind the chat and on the landing, where the graph is small, the trickle comes a little more often.
export const AMBIENT_SMALL_MS = 1200

export function ambientPeriod(variant: "full" | "mini" | "background"): number {
  return variant === "full" ? AMBIENT_MS : AMBIENT_SMALL_MS
}

function hash(text: string): number {
  let h = 0
  for (let i = 0; i < text.length; i++) h = (h * 31 + text.charCodeAt(i)) >>> 0
  return h
}

// Which panes are due a new dot. `last` is updated; a new pane waits a hashed offset so dots do not march together.
export function ambientDue(panes: readonly string[], last: Map<string, number>, now: number, period = AMBIENT_MS): string[] {
  const due: string[] = []
  for (const paneId of panes) {
    const seen = last.get(paneId)
    if (seen === undefined) {
      last.set(paneId, now - period + (hash(paneId) % period))
      continue
    }
    if (now - seen >= period) {
      last.set(paneId, now)
      due.push(paneId)
    }
  }
  for (const paneId of [...last.keys()]) if (!panes.includes(paneId)) last.delete(paneId)
  return due
}

export interface ClusterMotion {
  // Seconds for one drift cycle; negative delay so clusters start apart.
  duration: number
  delay: number
  // Drift reach in px (6 to 12).
  dx: number
  dy: number
}

// Slow, small, different per space, the same every time for the same space.
export function clusterMotion(spaceId: string): ClusterMotion {
  const h = hash(spaceId)
  const duration = 22 + (h % 13)
  return { duration, delay: -((h >>> 4) % duration), dx: 6 + ((h >>> 8) % 7), dy: 6 + ((h >>> 12) % 7) }
}
