import type { ShellLayer } from "../shell/shellLayers.js"

// Where each named ring's label sits when the shell is open, in the canvas's CSS pixels. Pure; the numbers follow the drawing (shellDraw.ts).

const DESIGN_W = 800
const DESIGN_H = 560
// Design units: the labels start this far right of the middle; the stack of rings is shifted left by SHIFT.
const LABEL_AT = 45
const SHIFT = -125
// Rows are at least this far apart, so each is a 44 px tap with a little air.
export const ROW_PX = 46
// Room kept above and below the stack for the first and last ring's own height.
const MARGIN_PX = 90

export interface RingRow {
  id: string
  name: string
  status: string
  hot: boolean
  working: boolean
  faint: boolean
  // Left edge, vertical middle and width of the label, in CSS pixels from the canvas's top left.
  x: number
  y: number
  w: number
}

function scaleOf(w: number, h: number): number {
  return Math.min(w / DESIGN_W, h / DESIGN_H)
}

// The gap between rings, in design units: wide enough for 44 px rows, narrower when many rings must fit the height.
export function ringGap(w: number, h: number, count: number): number {
  const sc = scaleOf(w, h)
  if (sc <= 0) return 56
  const wanted = ROW_PX / sc
  if (count < 2) return wanted
  const room = (h - MARGIN_PX) / ((count - 1) * sc)
  return Math.max(Math.min(wanted, room), 20)
}

export function ringRows(layers: readonly ShellLayer[], w: number, h: number): RingRow[] {
  const sc = scaleOf(w, h)
  const gap = ringGap(w, h, layers.length)
  const mid = (layers.length - 1) / 2
  const x = w / 2 + sc * LABEL_AT
  const rows: RingRow[] = []
  layers.forEach((layer, i) => {
    if (layer.label === null) return
    rows.push({ id: layer.id, name: layer.label, status: layer.sub, hot: layer.hot, working: layer.working, faint: layer.faint, x, y: h / 2 + sc * (i - mid) * gap, w: Math.max(0, w - x - 4) })
  })
  return rows
}

// A ring that opens a space; "more" is the rest folded into one, which opens the Spaces list.
export function opensSpace(id: string): "space" | "list" {
  return id === "more" ? "list" : "space"
}

export function sceneSize(box: { w: number; h: number }, rings: number): { w: number; h: number } {
  if (box.w <= 0 || box.h <= 0) return { w: 0, h: 0 }
  const w = Math.min(box.w, 640)
  const needed = Math.max(0, rings - 1) * ROW_PX + MARGIN_PX + 40
  const h = Math.min(box.h, Math.max(Math.round(w * 0.9), needed))
  return { w, h }
}
