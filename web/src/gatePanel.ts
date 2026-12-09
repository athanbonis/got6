import { healthBadge, type PrCardView, type SlotLine, type DiagramGroup } from "../../src/shared/prCard.js"
import { isInterrupted } from "../../src/shared/qualityGate.js"
import type { ChangeStatus } from "../../src/shared/changes.js"

// Pure view logic for the PR checks panel: status header, one row per slot, and the diagram layout.

export type Tone = "ok" | "warn" | "bad" | "info" | "muted"

export interface RowView {
  key: string
  tone: Tone
  icon: string
  pill: string
  label: string
  reason: string
  source: string
  // A row waiting to be run; the panel counts these once instead of repeating "Waiting for ..." on each.
  open: boolean
}

const ICON: Record<Tone, string> = { ok: "✓", warn: "!", bad: "×", info: "↻", muted: "" }
const WAITING = /^Waiting for /

export function rowView(line: SlotLine, index: number): RowView {
  const key = `${line.slot}-${index}`
  const base = { key, label: line.label, source: line.source }
  if (line.state === "none") {
    const waiting = WAITING.test(line.summary)
    return { ...base, tone: "muted", icon: ICON.muted, pill: "Not run", reason: waiting ? "Not run yet." : line.summary, open: waiting }
  }
  if (line.state === "skipped") {
    const cut = isInterrupted({ state: line.state, summary: line.summary })
    return { ...base, tone: cut ? "warn" : "muted", icon: cut ? ICON.warn : ICON.muted, pill: cut ? "Interrupted" : "Skipped", reason: line.summary, open: cut }
  }
  const map = { pass: ["ok", "Pass"], warn: ["warn", "Warn"], fail: ["bad", "Fail"], running: ["info", "Running"] } as const
  const [tone, pill] = map[line.state]
  return { ...base, tone, icon: ICON[tone], pill, reason: line.summary, open: false }
}

export interface HeaderView {
  tone: Tone
  title: string
  gate: string
  size: string
  health: { text: string; loud: boolean } | null
}

export function headerView(card: PrCardView): HeaderView {
  const { verdict } = card
  const tone: Tone = verdict.blocked.length > 0 ? "bad" : verdict.running > 0 || verdict.interrupted > 0 ? "info" : verdict.warnings > 0 ? "warn" : "ok"
  const files = `${card.size.files} ${card.size.files === 1 ? "file" : "files"}, ${card.size.lines} ${card.size.lines === 1 ? "line" : "lines"}`
  return { tone, title: verdict.label, gate: card.size.size === "big" ? "Full gate" : "Light gate", size: files, health: card.health === null ? null : healthBadge(card.health) }
}

// One note for all rows that still wait, instead of a repeat on each.
export function openNote(rows: readonly RowView[]): string | null {
  const count = rows.filter((row) => row.open).length
  return count === 0 ? null : `${count} ${count === 1 ? "check has" : "checks have"} not run yet.`
}

export const DIAGRAM_WIDTH = 640
export const LABEL_COL = 110
const BOX_H = 24
const GAP = 8
const PAD = 8
const CHAR = 6.6
const BOX_PAD = 16

export interface PlacedFile {
  name: string
  status: ChangeStatus
  x: number
  y: number
  w: number
}

export interface PlacedGroup {
  name: string
  y: number
  h: number
  files: PlacedFile[]
  more: { text: string; x: number; y: number } | null
}

export interface DiagramLayout {
  width: number
  height: number
  boxH: number
  groups: PlacedGroup[]
}

// Boxes are sized to their full file name and wrap onto new rows; nothing is cut off.
export function layoutDiagram(groups: readonly DiagramGroup[]): DiagramLayout {
  const room = DIAGRAM_WIDTH - LABEL_COL
  let top = 0
  const placed = groups.map((group): PlacedGroup => {
    let x = 0
    let row = 0
    const next = (w: number): { x: number; row: number } => {
      if (x > 0 && x + w > room) {
        row += 1
        x = 0
      }
      const at = { x, row }
      x += w + GAP
      return at
    }
    const files = group.files.map((file): PlacedFile => {
      const w = Math.min(room, Math.ceil(file.name.length * CHAR + BOX_PAD))
      const at = next(w)
      return { name: file.name, status: file.status, x: LABEL_COL + at.x, y: top + PAD + at.row * (BOX_H + GAP), w }
    })
    let more: PlacedGroup["more"] = null
    if (group.more > 0) {
      const text = `+${group.more} more`
      const at = next(Math.ceil(text.length * CHAR) + BOX_PAD)
      more = { text, x: LABEL_COL + at.x, y: top + PAD + at.row * (BOX_H + GAP) }
    }
    const rows = Math.max(1, row + 1)
    const h = PAD * 2 + rows * BOX_H + (rows - 1) * GAP
    const out = { name: group.name, y: top, h, files, more }
    top += h
    return out
  })
  return { width: DIAGRAM_WIDTH, height: Math.max(top, 24), boxH: BOX_H, groups: placed }
}
