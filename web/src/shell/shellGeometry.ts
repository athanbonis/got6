// The Shell drawing's math: pure, no DOM. Engraved layers of fine lines; the state shapes how they move.

export type ShellState = "idle" | "thinking" | "working" | "needs" | "finished"
export const SHELL_STATES: readonly ShellState[] = ["idle", "thinking", "working", "needs", "finished"]

// How long the finished ripple lasts, in seconds.
export const FINISHED_S = 3.5

export interface ShellShape {
  lines: number
  points: number
  hair: number
  guilloche: number
  // The design box the radii are written in.
  vw: number
  vh: number
  // Multiplies each line's alpha (tiny lines need more ink to read).
  ink: number
}

export const BIG_SHAPE: ShellShape = { lines: 18, points: 240, hair: 0.6, guilloche: 1, vw: 800, vh: 560, ink: 1 }

// Labels belong to the opened graph; a big shell without them (Talk) passes labels={false}.
export function showsLabels(size: "tiny" | "big", labels: boolean | undefined): boolean {
  return labels ?? size === "big"
}

// One weight per state, summing to 1; they glide to the new state instead of jumping.
export type Weights = readonly [number, number, number, number, number]

export function weightsOf(state: ShellState): Weights {
  const at = SHELL_STATES.indexOf(state)
  return [0, 1, 2, 3, 4].map((i) => (i === at ? 1 : 0)) as unknown as Weights
}

export function blendWeights(current: Weights, state: ShellState, dt: number, reduce: boolean): { weights: Weights; moving: boolean } {
  const goal = weightsOf(state)
  if (reduce) return { weights: goal, moving: current.some((v, i) => v !== goal[i]) }
  const k = 1 - Math.exp(-dt * 5.5)
  let moving = false
  const next = current.map((v, i) => {
    const n = v + (goal[i] - v) * k
    if (Math.abs(goal[i] - n) < 0.002) return goal[i]
    moving = true
    return n
  })
  return { weights: next as unknown as Weights, moving }
}

export function ease(p: number): number {
  return p < 0.5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2
}

// Moves a 0..1 progress toward a goal at a fixed pace (seconds for the whole way).
export function approach(value: number, goal: number, dt: number, seconds: number): number {
  const step = dt / seconds
  return goal > value ? Math.min(goal, value + step) : Math.max(goal, value - step)
}

export interface PointInput {
  // Position around the ring, in radians.
  r: number
  // Line across the layer, -0.5..0.5.
  q: number
  layer: number
  // Seconds of motion.
  t: number
  weights: Weights
  // How busy this layer is (0..1) and how much it asks for the owner (0..1).
  busy: number
  hot: number
  // Seconds since the state began.
  age: number
  reduce: boolean
  guilloche: number
}

const TAU = Math.PI * 2

// One point of one line, in design units around the centre.
export function shellPoint(p: PointInput): { x: number; y: number } {
  const { r, q, layer: i, t, reduce, hot } = p
  const think = p.weights[1]
  const done = p.weights[4]
  const a = p.busy
  const ang = r + (i * TAU) / 9 + 0.32 * Math.sin(r) + 0.05 * Math.sin(t * 0.4) + think * 0.26 * Math.sin(t * 1.6) + a * 0.09 * Math.sin(t + i)
  let R = 143 + 78 * Math.cos(r + q * 0.85) + 15 * Math.sin(3 * r + q + 0.25 * Math.sin(t * 0.4 + i)) + q * 33
  R *= 0.87 + 0.014 * Math.sin(t * 1.2) - think * (0.14 + 0.055 * Math.cos(t * 3)) + hot * (0.12 + 0.026 * Math.sin(t * 3))
  R += a * 11 * Math.sin(4 * r + i - t * 2)
  if (!reduce) R += done * 18 * Math.exp(-((p.age - 1 - 0.3 * Math.cos(r + i)) ** 2) * 6)
  if (p.guilloche) R += p.guilloche * (2.6 + 1.6 * Math.cos(2 * r + i)) * Math.sin(22 * r + q * 9 + i * 1.7) * (1 - 0.6 * Math.abs(q))
  return { x: R * Math.cos(ang), y: R * Math.sin(ang) }
}

export interface LineLook {
  width: number
  alpha: number
}

// Stroke width of a layer and opacity of one of its lines. Reduced motion shows the state by stroke, not movement.
export function lineLook(input: { hair: number; weights: Weights; busy: number; hot: number; q: number; layer: number; faint: boolean; reduce: boolean; flash: number }): LineLook {
  const { weights, busy: a, hot, q, layer, faint, reduce } = input
  const width = input.hair * (1 + 0.9 * hot + (reduce ? 0.8 : 0.35) * a) * (faint ? 0.8 : 1)
  const layerA = (faint ? 0.4 : 1) * (1 - 0.025 * layer)
  const al = (0.5 + 0.22 * a + 0.34 * hot + 0.1 * weights[1] + 0.12 * weights[4] + 0.45 * input.flash) * (1 - 0.32 * Math.abs(q)) * layerA
  return { width, alpha: Math.min(1, al) }
}

// Reduced motion: the finished state flashes once and fades.
export function finishedFlash(reduce: boolean, finished: boolean, age: number): number {
  return reduce && finished ? Math.exp(-age / 1.1) : 0
}

export interface ExplodeLook {
  // Scale of each layer, flatten factor, horizontal shift of the stack (design units), gap between layers.
  scale: number
  flatten: number
  shift: number
  gap: number
}

// gap: the space between layers when open, in design units (a phone list asks for more).
export function explodeLook(ex: number, gap = 56): ExplodeLook {
  return { scale: 1 + (0.55 - 1) * ex, flatten: 1 + (0.3 - 1) * ex, shift: -125 * ex, gap: gap * ex }
}

// Which layer a press at y (CSS px, from the canvas top) lands on when the shell is fully open: the nearest row, null outside the stack.
// With x too, a press left or right of the rings and their labels is outside (design units from the middle: rings to -260, labels to +200).
export function layerAtY(y: number, w: number, h: number, count: number, shape: { vw: number; vh: number } = BIG_SHAPE, x?: number): number | null {
  if (count === 0) return null
  const sc = Math.min(w / shape.vw, h / shape.vh)
  if (x !== undefined && (x - w / 2 < -260 * sc || x - w / 2 > 200 * sc)) return null
  const step = sc * explodeLook(1).gap
  const mid = (count - 1) / 2
  const index = Math.round(mid + (y - h / 2) / step)
  return index >= 0 && index < count ? index : null
}

// The box a big shell takes in a column of this width.
export function bigSize(containerWidth: number, max = 560): { w: number; h: number } {
  const w = Math.max(160, Math.round(Math.min(max, containerWidth)))
  return { w, h: Math.round(w * 0.7) }
}

// How many pixels of backing store a canvas needs per CSS pixel: the device ratio, capped.
export function backingScale(deviceRatio: number | undefined): number {
  return Math.min(deviceRatio && deviceRatio > 0 ? deviceRatio : 1, 2.5)
}
