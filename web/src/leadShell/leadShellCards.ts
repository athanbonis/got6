import { MAX_MARKS, MAX_MARKS_WIDE } from "./shellProgress.js"
import type { ShellView } from "./leadShellMachine.js"

// The waiting Decision cards in the shell view: when they show, how much room they take, swipes and the "All answered." note. Pure.

// The cards sit in the lower part; the shell draws in the top share of the frame.
const SHELL_SHARE = 0.46
// Room kept at the bottom for "Back to chat".
const BACK_ROOM = 76
// Smallest card area, so a short window still gets a readable card.
const MIN_CARDS = 180

// Cards show in the shell view only; the opened rings need the whole stage.
export function cardsShown(view: ShellView, count: number): boolean {
  return view === "shell" && count > 0
}

// The height the shell keeps while cards show.
export function shellRoom(h: number): number {
  return Math.max(0, Math.min(Math.round(h * SHELL_SHARE), h - MIN_CARDS - BACK_ROOM))
}

// The tallest the card area gets; a longer card scrolls inside.
export function cardsMaxHeight(h: number): number {
  return Math.max(MIN_CARDS, h - shellRoom(h) - BACK_ROOM)
}

// The shell keeps at least this much height above an open project panel.
const PANEL_SHELL_MIN = 190

// The tallest a project's panel gets (it sits where the cards do): at least the cards' room, more when the frame is tall enough to keep the shell readable above it.
export function panelMaxHeight(h: number, top: number): number {
  return Math.max(cardsMaxHeight(h), h - BACK_ROOM - CARD_CLEAR - top - PANEL_SHELL_MIN)
}

// Clear space between the shell's box and the top card.
export const CARD_CLEAR = 24
// The most the shell keeps of its size while cards wait, so it always reads as smaller; less if the room is short.
export const CARDS_SCALE = 0.6
const MIN_SCALE = 0.25

// While cards wait the shell keeps its size and draws scaled down, centred in the room between the top (below
// any header in the frame) and the card's top, so the change can animate. frame: the frame's height; art: the
// shell's box height; cards: the card area's height; top: what sits over the frame's top edge.
export function shellFit(frame: number, art: number, cards: number, top: number): { scale: number; shift: number } {
  if (frame <= 0 || art <= 0 || cards <= 0) return { scale: 1, shift: 0 }
  const cardTop = frame - BACK_ROOM - cards
  const room = Math.max(0, cardTop - CARD_CLEAR - top)
  const scale = Math.max(MIN_SCALE, Math.min(CARDS_SCALE, room / art))
  return { scale: Math.round(scale * 1000) / 1000, shift: Math.round(top + room / 2 - frame / 2) }
}

// Air between the marks and what lies below them.
const MARKS_CLEAR = 6

// The height the marks round the drawing can use: from under any header (top) to over the cards or panel (their height, 0 with none) or "Back to chat".
export function marksRoom(frame: number, cards: number, top: number): { top: number; bottom: number } {
  return { top, bottom: Math.max(top, frame - BACK_ROOM - Math.max(0, cards) - MARKS_CLEAR) }
}

// A phone with no card or panel open: the drawing is a little smaller, so the names beside it fit.
export const CALM_PHONE = { scale: 0.68, shift: -20 }

// Widths are the frame's own: in the shell view that is the whole window, as the projects rail is hidden.
const PHONE_FRAME = 560
const WIDE_FRAME = 760

export function calmFit(width: number, view: ShellView): { scale: number; shift: number } | null {
  return width < PHONE_FRAME && view === "shell" ? CALM_PHONE : null
}

// How many marks fit before the rest fold.
export function marksThatFit(width: number): number {
  return width < WIDE_FRAME ? MAX_MARKS : MAX_MARKS_WIDE
}

// A swipe must go this far sideways, and clearly more sideways than up or down.
export const SWIPE_MIN = 48

// -1: to the previous card (swipe right), 1: to the next (swipe left), 0: not a swipe.
export function swipeStep(dx: number, dy: number): -1 | 0 | 1 {
  if (Math.abs(dx) < SWIPE_MIN || Math.abs(dx) < Math.abs(dy) * 1.5) return 0
  return dx < 0 ? 1 : -1
}

// How long "All answered." stays before it fades out.
export const ALL_ANSWERED_MS = 3500

// The note shows when the last card was just answered with the cards on screen.
export function allAnswered(before: number, now: number, view: ShellView): boolean {
  return before > 0 && now === 0 && view === "shell"
}
