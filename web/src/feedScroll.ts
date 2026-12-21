import type { Message } from "../../src/shared/types.js"

// Scroll decisions for a chat feed: where it lands on open, whether a new message follows, and the "new below" pill.

// Within this of the bottom, a new message scrolls into view.
export const FOLLOW_SLACK_PX = 80

export function nearBottom({ scrollTop, scrollHeight, clientHeight }: { scrollTop: number; scrollHeight: number; clientHeight: number }, slack = FOLLOW_SLACK_PX): boolean {
  return scrollHeight - scrollTop - clientHeight <= slack
}

export type Landing = { kind: "bottom" } | { kind: "message"; id: string }

// On open: at the first unread when there are several, else at the latest.
export function landingFor(messages: readonly Pick<Message, "id">[], newId: string | null): Landing {
  if (newId === null) return { kind: "bottom" }
  const index = messages.findIndex((message) => message.id === newId)
  if (index < 0 || messages.length - index < 2) return { kind: "bottom" }
  return { kind: "message", id: newId }
}

// The first message after the one last seen as newest; all of them when it is gone.
export function arrivedAfter<T extends Pick<Message, "id">>(messages: readonly T[], lastId: string | null): T[] {
  if (lastId === null) return [...messages]
  const index = messages.findIndex((message) => message.id === lastId)
  return index < 0 ? [] : messages.slice(index + 1)
}

export interface NewBelow {
  firstId: string | null
  count: number
}

export const NO_NEW_BELOW: NewBelow = { firstId: null, count: 0 }

// A message as the pill sees it; lead is set on prompts the lead sent, source on Got6's own.
export interface ArrivedMessage {
  id: string
  kind: Message["kind"]
  lead?: unknown
  source?: unknown
}

function ownMessage(message: ArrivedMessage): boolean {
  return message.kind === "prompt" && message.lead === undefined && message.source === undefined
}

// New messages came in: follow them when near the bottom or when the owner sent one; else count them for the pill.
export function onArrived(state: NewBelow, arrived: readonly ArrivedMessage[], atBottom: boolean): { follow: boolean; state: NewBelow } {
  if (arrived.length === 0) return { follow: false, state }
  if (atBottom || arrived.some(ownMessage)) return { follow: true, state: NO_NEW_BELOW }
  return { follow: false, state: { firstId: state.firstId ?? arrived[0].id, count: state.count + arrived.length } }
}

// Reaching the bottom clears the pill.
export function onScrolled(state: NewBelow, atBottom: boolean): NewBelow {
  return atBottom && state.count > 0 ? NO_NEW_BELOW : state
}

export function newBelowText(count: number): string {
  return count === 1 ? "↓ New message" : `↓ ${count} new messages`
}

// Still following the bottom after a scroll event. A picture that loads right after the view went to the bottom
// leaves it short of the new bottom: only a view that moved up stops following.
export function followsAfterScroll(following: boolean, top: number, bottomTop: number, near: boolean): boolean {
  return near || (following && top >= bottomTop)
}

// The jump-to-latest button: shown once the view is more than one screen above the bottom.
export function farFromBottom({ scrollTop, scrollHeight, clientHeight }: { scrollTop: number; scrollHeight: number; clientHeight: number }): boolean {
  return clientHeight > 0 && scrollHeight - scrollTop - clientHeight > clientHeight
}

// Whether the button shows, and whether it carries the dot (messages came in while scrolled up).
export function jumpButton(far: boolean, unseen: number): { show: boolean; dot: boolean } {
  return { show: far, dot: far && unseen > 0 }
}

export function jumpBehavior(reduceMotion: boolean): ScrollBehavior {
  return reduceMotion ? "auto" : "smooth"
}
