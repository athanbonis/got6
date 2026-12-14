import { isQuietReply } from "./quietReply.js"
import type { Message } from "./types.js"

export type ReadState = Readonly<Record<string, string>>

// Exactly what Date.toISOString writes, so times compare as text.
const ISO_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/

export function isSeenTime(value: unknown): value is string {
  return typeof value === "string" && ISO_TIME.test(value) && Number.isFinite(Date.parse(value))
}

// When a space was last seen; a space with no read state counts as seen up to the cutoff.
export function seenFor(read: ReadState, cutoff: string | null, workspaceId: string): string | null {
  return Object.hasOwn(read, workspaceId) ? read[workspaceId] : cutoff
}

// The one rule for unread: an agent message newer than when its space was last seen. The lead's quiet replies never are.
export function isUnreadMessage(message: Message, seen: string | null): boolean {
  return message.kind !== "prompt" && !isQuietReply(message) && (seen === null || message.at > seen)
}
