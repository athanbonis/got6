import { BIG_SHAPE, type ShellShape } from "./shellGeometry.js"

// The only thing that changes with a shell's pixel size. The shape (BIG_SHAPE) and its layers are the one geometry; a small shell draws the same
// shape with a firmer line (a whole number of device pixels, so it stays crisp) and fewer rings (lines per layer, spread over the same width).
// Above SMALL_MAX_PX nothing changes: the graph and Talk draw BIG_SHAPE as it is.

export interface SizeLook {
  rings: number
  // Line weight in CSS px, before the state widens it.
  hair: number
  // How much larger the drawing is in its box: the shell spans about 55% of the design box, so a small one is zoomed to fill what it has.
  zoom: number
  // Multiplies each line's alpha.
  ink: number
  // Points per line; a few pixels across, so fewer are enough.
  points: number
}

export const SMALL_MAX_PX = 64

// Up to `max` px: rings, and the line weight in CSS px (then snapped to whole device pixels).
const STEPS: readonly { max: number; rings: number; weight: number; ink: number; points: number; zoom: number }[] = [
  { max: 16, rings: 3, weight: 1, ink: 1.5, points: 48, zoom: 1.7 },
  { max: 24, rings: 4, weight: 0.9, ink: 1.4, points: 56, zoom: 1.7 },
  { max: 32, rings: 5, weight: 0.85, ink: 1.3, points: 72, zoom: 1.7 },
  { max: 48, rings: 5, weight: 0.7, ink: 0.9, points: 96, zoom: 1.5 },
  { max: SMALL_MAX_PX, rings: 8, weight: 0.65, ink: 0.9, points: 120, zoom: 1.3 },
]

// Whole device pixels, at least one.
export function snapToDevice(css: number, dpr: number): number {
  const ratio = Number.isFinite(dpr) && dpr > 0 ? dpr : 1
  return Math.max(1, Math.round(css * ratio)) / ratio
}

// `px` is the shell's longer side in CSS px (the shell is drawn to fit its box).
export function sizeLook(px: number, dpr: number): SizeLook {
  const step = STEPS.find((s) => px <= s.max)
  if (!step) return { zoom: 1, rings: BIG_SHAPE.lines, hair: BIG_SHAPE.hair, ink: BIG_SHAPE.ink, points: BIG_SHAPE.points }
  return { zoom: step.zoom, rings: step.rings, hair: snapToDevice(step.weight, dpr), ink: step.ink, points: step.points }
}

export function shapeAt(px: number, dpr: number): ShellShape {
  const look = sizeLook(px, dpr)
  return { ...BIG_SHAPE, vw: BIG_SHAPE.vw / look.zoom, vh: BIG_SHAPE.vh / look.zoom, lines: look.rings, hair: look.hair, ink: look.ink, points: look.points }
}
