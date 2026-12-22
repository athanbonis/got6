// When the shell view comes to the front by itself. Pure: the page's facts and the clock go in, one "open" comes out.

// This long without the owner touching the page opens the shell.
export const SHELL_AFTER_MS = 3 * 60_000
// Smaller pointer moves are a nudged desk, not the owner.
export const POINTER_SLACK_PX = 6
// The page looks this often; a much longer gap means the computer slept.
export const LOOK_MS = 1000
export const SLEPT_MS = 15_000

export interface Rest {
  // The 3 minutes count from here, by the clock: timers sleep in a hidden tab.
  since: number
  // Something in the lead's chat the owner has not seen. It keeps the chat in front.
  unread: boolean
  // The owner did something since that arrived; reaching the end of the chat then makes it read.
  touched: boolean
  // Back after a while: what is on screen may be old until the server is asked again.
  stale: boolean
}

// What the page shows at a look.
export interface RestLook {
  // The chat is in front.
  chat: boolean
  // Something the shell would interrupt.
  busy: boolean
  // The chat is scrolled to its end.
  atEnd: boolean
}

export type RestEvent =
  // The owner touched, typed, pointed or scrolled by hand.
  | { type: "act" }
  // The chat moved, or a card came.
  | { type: "stir" }
  // A message from the lead; seen: the page was in front of the owner.
  | { type: "news"; seen: boolean }
  | { type: "left" }
  | { type: "back" }
  | { type: "fresh" }
  | { type: "look"; page: RestLook }

export function startRest(now: number): Rest {
  return { since: now, unread: false, touched: false, stale: false }
}

export function restStep(rest: Rest, event: RestEvent, now: number): { rest: Rest; open: boolean } {
  const still = (next: Rest): { rest: Rest; open: boolean } => ({ rest: next, open: false })
  switch (event.type) {
    case "act":
      return still({ ...rest, since: now, touched: true })
    case "stir":
    case "left":
      return still({ ...rest, since: now })
    case "news":
      return still({ ...rest, since: now, unread: rest.unread || !event.seen, touched: event.seen && rest.touched })
    case "back":
      return still(now - rest.since < SHELL_AFTER_MS ? { ...rest, since: now } : { ...rest, stale: true })
    case "fresh":
      return still({ ...rest, stale: false })
    case "look": {
      const { chat, busy, atEnd } = event.page
      // While any of these holds the time does not run; it starts again when they end.
      if (!chat || busy) return still({ ...rest, since: now })
      if (rest.unread) return still({ ...rest, since: now, unread: !(rest.touched && atEnd) })
      if (rest.stale || now - rest.since < SHELL_AFTER_MS) return still(rest)
      return { rest: { ...rest, since: now }, open: true }
    }
    default:
      event satisfies never
      return still(rest)
  }
}

export function pointerMoved(from: { x: number; y: number } | null, to: { x: number; y: number }): boolean {
  return from === null || Math.hypot(to.x - from.x, to.y - from.y) >= POINTER_SLACK_PX
}

// The shell's swing (leadShell.css), when a space typed is still meant for the chat, not for the button that has focus.
const SWING_MS = 800

// The shell opened while the owner was about to type in the chat: does this key belong there?
export function typedForChat(key: { key: string; ctrlKey: boolean; metaKey: boolean; altKey: boolean }, sinceOpen: number): boolean {
  if (key.ctrlKey || key.metaKey) return !key.altKey && key.key.toLowerCase() === "v"
  if (key.key === " ") return sinceOpen < SWING_MS
  // Dead and Process: an accent, or a word being composed.
  return key.key.length === 1 || key.key === "Dead" || key.key === "Process"
}
