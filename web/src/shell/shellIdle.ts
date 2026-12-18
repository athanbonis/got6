import { BACK_AFTER_MS } from "../liveCalm.js"

// When the big shell comes to the middle of the chat and when input sends it back: pure rules.

// Milliseconds until the owner counts as idle (0: now).
export function idleLeft(lastInput: number, now: number): number {
  return Math.max(0, lastInput + BACK_AFTER_MS - now)
}

export interface InputFacts {
  // The event's kind: a key (and which), a pointer move or press, a wheel, a touch, a focus.
  kind: "key" | "move" | "press" | "wheel" | "touch" | "focus"
  key?: string
  centred: boolean
  exploded: boolean
  // The event is on the big shell itself.
  onShell: boolean
}

export interface InputEffect {
  // The owner is here: the idle clock starts again.
  restart: boolean
  // The shell goes back to the background.
  back: boolean
  // The exploded layers close.
  close: boolean
}

export function inputEffect(f: InputFacts): InputEffect {
  const here: InputEffect = { restart: true, back: false, close: false }
  // Touching the shell itself is how it is opened and closed: it stays.
  if (f.onShell) return here
  if (f.exploded) {
    if (f.kind === "key" && f.key === "Escape") return { ...here, close: true }
    // A move over the open layers is reading them.
    if (f.kind === "move") return here
    return { restart: true, back: true, close: true }
  }
  return { ...here, back: f.centred }
}

// Small pointer jitter is not the owner coming back.
export function movedEnough(from: { x: number; y: number } | null, to: { x: number; y: number }, min = 6): boolean {
  return from === null || Math.abs(to.x - from.x) + Math.abs(to.y - from.y) >= min
}

// When the big shell is on the Lead page: an empty chat, or the owner idle. While the chat is in use nothing is mounted.
export type BackdropMode = "empty" | "idle" | null

export function backdropMode(f: { empty: boolean; centred: boolean; covered: boolean }): BackdropMode {
  if (f.covered) return null
  if (f.centred) return "idle"
  return f.empty ? "empty" : null
}
