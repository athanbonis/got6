import { createContext } from "react"
import type { MenuItem } from "./menuTypes.js"

// Before any message, for a space where the server has nothing read.
export const NOTHING_READ = "1970-01-01T00:00:00.000Z"

// Marks a space unread from a message, or from its newest agent message when none is given.
export type MarkUnread = (spaceId: string, beforeMessageId?: string) => void

export const MarkUnreadContext = createContext<MarkUnread>(() => undefined)

export const MESSAGE_UNREAD_LABEL = "Mark unread from here"
export const SPACE_UNREAD_LABEL = "Mark as unread"

export function spaceUnreadItem(onSelect: () => void): MenuItem {
  return { label: SPACE_UNREAD_LABEL, icon: "markUnread", onSelect }
}

export function messageUnreadItem(onSelect: () => void): MenuItem {
  return { label: MESSAGE_UNREAD_LABEL, icon: "markUnread", onSelect }
}

// This browser's read point after the server moved back; it must move back too, or it would push the server forward again.
export function localSeenAfterUnread(serverSeen: string | null): string {
  return serverSeen ?? NOTHING_READ
}

// A space marked unread while open stays unread until it is left and opened again,
// even as the user scrolls, types or new messages arrive.
export function holdAfterMark(held: string | null, spaceId: string, openSpaceId: string | null): string | null {
  return spaceId === openSpaceId ? spaceId : held
}

// The hold ends as soon as another space, or none, is open.
export function holdOnOpen(held: string | null, openSpaceId: string | null): string | null {
  return held === openSpaceId ? held : null
}

export function mayMarkSeen(held: string | null, openSpaceId: string | null): boolean {
  return held === null || held !== openSpaceId
}

// Offered only when there is nothing unread yet to show.
export function offerSpaceUnread(unread: boolean): boolean {
  return !unread
}
