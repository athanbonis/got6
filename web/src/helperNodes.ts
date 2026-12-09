import type { AgentHelper } from "../../src/shared/types.js"

// Satellite nodes for an agent's helpers: pure layout, so the graph only draws it.
// Nodes sit in free space round their own card, never over a card or each other's label; what does not fit folds into a "+N helpers" badge on the card.

export const MAX_SATELLITES = 4
export const SAT_R = 6
export const LABEL_H = 11
export const LABEL_CHARS = 12
const LABEL_CHAR_W = 5.6
const LABEL_GAP = 3
const CARD_PAD = 8
const RINGS = [34, 56, 80]
const ANGLE_STEP = (14 * Math.PI) / 180
const MAX_STEPS = 7
const BADGE_W = 64
const BADGE_H = 15

export interface Rect {
  x: number
  y: number
  w: number
  h: number
}

export interface Satellite {
  id: string
  x: number
  y: number
  title: string
  label: string
  // Where the label's text sits (centre bottom) and its box.
  labelAt: { x: number; y: number }
  // The line: from the card's edge to the node.
  line: { x1: number; y1: number; x2: number; y2: number }
}

export interface SatelliteLayout {
  nodes: Satellite[]
  // "+N helpers" on the card, for helpers past the cap or without room.
  more: { x: number; y: number; w: number; h: number; count: number; title: string } | null
}

// Distance from a card's centre to its edge along a direction.
function edge(dx: number, dy: number, w: number, h: number): number {
  const ax = Math.abs(dx)
  const ay = Math.abs(dy)
  if (ax < 1e-6) return h / 2
  if (ay < 1e-6) return w / 2
  return Math.min(w / 2 / ax, h / 2 / ay)
}

export function helperTitle(helper: Pick<AgentHelper, "task" | "model" | "type">): string {
  const task = helper.task && helper.task.trim() !== "" ? helper.task : helper.type && helper.type.trim() !== "" ? helper.type : "Helper"
  return `${task}\nModel: ${helper.model ? helper.model : "same as agent"}`
}

function cut(text: string): string {
  const chars = Array.from(text)
  return chars.length > LABEL_CHARS ? `${chars.slice(0, LABEL_CHARS - 1).join("")}…` : text
}

const GENERIC_TYPES = new Set(["general-purpose", "general", "sub-agent", "helper", "agent"])

// The helper's type when it is a named one (Explore), else the first two or three words of its task, about 12 characters.
export function helperLabel(helper: Pick<AgentHelper, "task" | "type">): string {
  const type = helper.type?.trim() ?? ""
  if (type !== "" && !GENERIC_TYPES.has(type.toLowerCase())) return cut(type)
  const words = (helper.task ?? "").trim().split(/\s+/).filter((word) => word !== "")
  if (words.length === 0) return "Helper"
  let take = Math.min(3, words.length)
  while (take > 2 && Array.from(words.slice(0, take).join(" ")).length > LABEL_CHARS) take--
  return cut(words.slice(0, take).join(" "))
}

function overlaps(a: Rect, b: Rect): boolean {
  return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h
}

// Whether a segment touches a rectangle (Liang-Barsky).
function crosses(x1: number, y1: number, x2: number, y2: number, r: Rect): boolean {
  let t0 = 0
  let t1 = 1
  const dx = x2 - x1
  const dy = y2 - y1
  const clips: [number, number][] = [
    [-dx, x1 - r.x],
    [dx, r.x + r.w - x1],
    [-dy, y1 - r.y],
    [dy, r.y + r.h - y1],
  ]
  for (const [p, q] of clips) {
    if (Math.abs(p) < 1e-9) {
      if (q < 0) return false
      continue
    }
    const t = q / p
    if (p < 0) {
      if (t > t1) return false
      if (t > t0) t0 = t
    } else {
      if (t < t0) return false
      if (t < t1) t1 = t
    }
  }
  return true
}

const grow = (r: Rect, by: number): Rect => ({ x: r.x - by, y: r.y - by, w: r.w + by * 2, h: r.h + by * 2 })

// Nodes fan out in free space on the card's outer side (away from `from`, normally the graph centre).
// others: the other cards of the graph. Never overlaps a card; a line never crosses one.
export function satelliteLayout(card: Rect, from: { x: number; y: number }, helpers: readonly AgentHelper[], others: readonly Rect[] = [], cap = MAX_SATELLITES): SatelliteLayout {
  if (helpers.length === 0) return { nodes: [], more: null }
  const cx = card.x + card.w / 2
  const cy = card.y + card.h / 2
  const base = Math.atan2(cy - from.y, cx - from.x)
  const cards = [grow(card, CARD_PAD), ...others.map((other) => grow(other, CARD_PAD))]
  const apart = others.map((other) => grow(other, 4))

  const candidates: { angle: number; ring: number; cost: number }[] = []
  for (let k = -MAX_STEPS; k <= MAX_STEPS; k++) {
    RINGS.forEach((ring, i) => candidates.push({ angle: base + k * ANGLE_STEP, ring, cost: Math.abs(k) + i * 2.5 + (k < 0 ? 0.01 : 0) }))
  }
  candidates.sort((a, b) => a.cost - b.cost)

  // Boxes taken so far (nodes and labels) and the lines drawn.
  const taken: Rect[] = []
  const lines: { x1: number; y1: number; x2: number; y2: number }[] = []
  const nodes: Satellite[] = []
  const folded: AgentHelper[] = []

  helpers.forEach((helper, index) => {
    if (index >= cap) {
      folded.push(helper)
      return
    }
    const label = helperLabel(helper)
    const labelW = Array.from(label).length * LABEL_CHAR_W + 4
    for (const candidate of candidates) {
      const dx = Math.cos(candidate.angle)
      const dy = Math.sin(candidate.angle)
      const start = edge(dx, dy, card.w, card.h)
      const r = start + candidate.ring
      const x = cx + dx * r
      const y = cy + dy * r
      const dot: Rect = { x: x - SAT_R - 1, y: y - SAT_R - 1, w: SAT_R * 2 + 2, h: SAT_R * 2 + 2 }
      const text: Rect = { x: x - labelW / 2, y: y - SAT_R - LABEL_GAP - LABEL_H, w: labelW, h: LABEL_H }
      const line = { x1: cx + dx * start, y1: cy + dy * start, x2: x, y2: y }
      if (cards.some((c) => overlaps(dot, c) || overlaps(text, c))) continue
      if (taken.some((t) => overlaps(dot, t) || overlaps(text, t))) continue
      // The line starts on the card's edge and leaves it outward; it may not cross any other card, node or label.
      if (apart.some((c) => crosses(line.x1, line.y1, line.x2, line.y2, c))) continue
      if (taken.some((t) => crosses(line.x1, line.y1, line.x2, line.y2, t))) continue
      if (lines.some((l) => crosses(l.x1, l.y1, l.x2, l.y2, text))) continue
      taken.push(dot, text)
      lines.push(line)
      nodes.push({ id: helper.id, x, y, title: helperTitle(helper), label, labelAt: { x, y: y - SAT_R - LABEL_GAP }, line })
      return
    }
    folded.push(helper)
  })

  if (folded.length === 0) return { nodes, more: null }
  const count = folded.length
  const title = folded.map((helper) => helperTitle(helper)).join("\n\n")
  return { nodes, more: { x: card.x + card.w - BADGE_W / 2 - 6, y: card.y + card.h - BADGE_H / 2 - 4, w: BADGE_W, h: BADGE_H, count, title } }
}
