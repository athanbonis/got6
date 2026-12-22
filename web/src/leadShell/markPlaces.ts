import type { Spot } from "./shellProgress.js"

// Where the marks round the drawing go, by the real size of each label. Pure: the caller measures the words (useMarkPlaces.ts).
// Each side starts from its slots and moves a label up or down, away from the drawing's middle, until it clears its
// neighbour and the drawing and its longest word fits beside the screen's edge.

export interface MarkLabel {
  id: string
  // How far it drifts from its place, px each way.
  drift: number
  // Width of its longest word, or of its status line when that is wider.
  word: number
  // Height of its words wrapped at a width, the name cut to this many lines.
  height: (width: number, lines: number) => number
}

// The free height in the frame: from under any header to over the card or "Back to chat".
export interface Room {
  width: number
  top: number
  bottom: number
}

export interface MarkPlace {
  // The mark itself (the glyph's near edge is 5 px inside x); the words go outwards from it.
  x: number
  y: number
  left: boolean
  // The words wrap at this width, and the name stops at this many lines (null: whole name).
  width: number
  lines: number | null
}

// From x to where the words start: the button's padding, the glyph and the gap, less the 5 px it hangs inside.
const WORDS_AT = 20
// Kept free at the screen's edge.
const EDGE = 8
// Kept free between two labels, on top of their drift.
const GAP = 6
const TAP = 44
// The widest a name runs before it wraps, and the widest word worth moving a label for; a longer one breaks.
const MAX_WIDTH = 220
const MAX_WORD = 100
const STEP = 4
const MIN_WIDTH = 24

// Up to six marks: upper left, upper right, lower right, middle left, lower left, middle right, in degrees; the fold is a seventh.
const SLOTS = [-140, -40, 40, 180, 140, 0]
// More: rows down both sides, the most urgent on top.
const ROW = 46

// Whole names first; then shorter ones; then shorter ones whose long words may break.
const TRIES = [
  { lines: null, words: true },
  { lines: 3, words: true },
  { lines: 2, words: true },
  { lines: 2, words: false },
  { lines: 1, words: false },
] as const
// How much of the slots' own spread to keep; less when the height is short.
const SPREADS = [1, 0.75, 0.5, 0.25, 0]

interface Slot {
  label: MarkLabel
  left: boolean
  dy: number
}

function slots(labels: readonly MarkLabel[], ring: number): Slot[] {
  if (labels.length <= SLOTS.length)
    return labels.map((label, index) => {
      const angle = ((SLOTS[index] ?? 0) * Math.PI) / 180
      const dy = Math.sin(angle) * ring
      return { label, left: Math.cos(angle) < 0, dy: Math.abs(dy) < 1 ? 0 : dy }
    })
  const rows = Math.ceil(labels.length / 2)
  const pitch = Math.max(ROW, (1.7 * ring) / (rows - 1))
  return labels.map((label, index) => ({ label, left: index % 2 === 0, dy: (Math.floor(index / 2) - (rows - 1) / 2) * pitch }))
}

interface Fit {
  x: number
  width: number
  height: number
}

interface Placed extends Fit {
  slot: Slot
  dy: number
}

export function placeMarks(labels: readonly MarkLabel[], spot: Spot, room: Room): Map<string, MarkPlace> {
  const ring = spot.r * 1.22
  const nearest = Math.max(16, ring * 0.35)
  const half = Math.min(spot.cx, room.width - spot.cx)
  const widthAt = (x: number, drift: number): number => Math.min(MAX_WIDTH, half - x - WORDS_AT - EDGE - drift)

  // At this height off the middle: how near the drawing the mark can be, the width that leaves, and how tall the words then are.
  const fitAt = (label: MarkLabel, dy: number, lines: number): Fit => {
    const clear = Math.max(ring, spot.r + label.drift * 1.5 + 4)
    const across = (off: number): number => Math.sqrt(Math.max(0, clear * clear - off * off))
    const glyph = Math.max(nearest, across(Math.abs(dy)))
    let height = 0
    let x = glyph
    let width = 0
    // Taller words reach nearer the middle, which can push them out and make them taller again; it only grows, so it settles.
    for (let pass = 0; pass < 12; pass++) {
      x = Math.max(x, across(Math.max(0, Math.abs(dy) - height / 2)) - WORDS_AT)
      width = Math.max(MIN_WIDTH, Math.floor(widthAt(x, label.drift)))
      const next = Math.max(height, label.height(width, lines))
      if (next === height) break
      height = next
    }
    return { x, width, height }
  }

  const inRoom = (label: MarkLabel, dy: number, height: number): boolean => {
    const reach = Math.max(TAP / 2, height / 2 + label.drift)
    return spot.cy + dy - reach >= room.top && spot.cy + dy + reach <= room.bottom
  }

  const placeSide = (side: readonly Slot[], lines: number, words: boolean, spread: number, mid: number, force: boolean): Placed[] | null => {
    const down = room.bottom - spot.cy - mid >= spot.cy + mid - room.top ? 1 : -1
    // One label, from its slot outwards, past the one before it (null: past the middle line).
    const place = (slot: Slot, way: 1 | -1, before: Placed | null, middle: boolean): Placed | null => {
      const { label } = slot
      const need = words ? Math.min(label.word, MAX_WORD, widthAt(nearest, label.drift)) : 0
      for (let off = Math.abs(slot.dy) * spread; ; off += STEP) {
        const dy = mid + way * off
        const fit = fitAt(label, dy, lines)
        const tap = Math.max(TAP, fit.height) / 2
        const past = middle
          ? true
          : before === null
            ? off >= Math.max(tap, fit.height / 2 + label.drift + GAP / 2)
            : way * (dy - before.dy) >= Math.max(tap + Math.max(TAP, before.height) / 2, (fit.height + before.height) / 2 + label.drift + before.slot.label.drift + GAP)
        const fits = inRoom(label, dy, fit.height)
        if (past && fit.width >= need && (fits || force)) return { slot, dy, ...fit }
        // Out of the room, and further out only gets worse.
        if (!fits && off > Math.abs(slot.dy) * spread && !force) return null
        if (off > spot.r * 3 + 2000) return null
      }
    }
    const out: Placed[] = []
    const at = side.findIndex((slot) => slot.dy === 0)
    let middle: Placed | null = null
    if (at >= 0) {
      middle = place(side[at]!, down, null, true)
      if (middle === null) return null
      out.push(middle)
    }
    for (const way of [-1, 1] as const) {
      let before = middle
      for (const slot of side.filter((one) => Math.sign(one.dy) === way).sort((a, b) => Math.abs(a.dy) - Math.abs(b.dy))) {
        before = place(slot, way, before, false)
        if (before === null) return null
        out.push(before)
      }
    }
    return out
  }

  // How far the room's own middle is from the drawing's: a tall side may sit round that instead.
  const lean = (room.top + room.bottom) / 2 - spot.cy
  const solve = (side: readonly Slot[]): { placed: Placed[]; lines: number | null } => {
    // A side with more marks above than below (or the other way) may move by that, so the room on its short end is used too.
    const uneven = side.reduce((sum, slot) => sum + slot.dy, 0) / Math.max(1, side.length)
    for (const { lines, words } of TRIES)
      for (const mid of [0, lean, lean - uneven])
        for (const spread of SPREADS) {
          const placed = placeSide(side, lines ?? Number.MAX_SAFE_INTEGER, words, spread, mid, false)
          if (placed !== null) return { placed, lines }
        }
    // No room at all (a very low window): clear of each other, past the room's ends.
    return { placed: placeSide(side, 1, false, 0, 0, true) ?? [], lines: 1 }
  }

  const all = slots(labels, ring)
  const out = new Map<string, MarkPlace>()
  for (const side of [all.filter((slot) => slot.left), all.filter((slot) => !slot.left)]) {
    const { placed, lines } = solve(side)
    for (const { slot, dy, x, width } of placed) out.set(slot.label.id, { x: spot.cx + (slot.left ? -x : x), y: spot.cy + dy, left: slot.left, width, lines })
  }
  return out
}
