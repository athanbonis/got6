import type { Message } from "../../../src/shared/types.js"

type Line = Pick<Message, "kind" | "at">

// Where the chat ended when the shell came in front of it; null while it has no message.
export function chatEnd(messages: readonly Line[]): string | null {
  return messages.at(-1)?.at ?? null
}

// The lead's messages since then. By time, as older ones can still load in above.
export function newsSince(messages: readonly Line[], end: string | null): number {
  if (end === null) return 0
  return messages.filter((message) => message.kind !== "prompt" && message.at > end).length
}

export function newsText(count: number): string | null {
  return count === 0 ? null : `${count} new`
}

// What a screen reader hears as they come.
export function newsSpoken(count: number): string {
  return count === 0 ? "" : count === 1 ? "1 new message from the lead" : `${count} new messages from the lead`
}

export function backLabel(count: number): string {
  return count === 0 ? "Back to chat" : `Back to chat, ${newsText(count)}`
}
