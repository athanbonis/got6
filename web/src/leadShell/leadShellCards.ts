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
