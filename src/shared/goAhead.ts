import { questionCount } from "./reply.js"
import type { Message } from "./types.js"

// The owner's 👍 on a lead message goes to it as these words. The chat shows the 👍 on the message, not a bubble.
export const GO_AHEAD_TEXT = "Yes, go ahead."
const AMBIGUOUS_NOTE = "It asked more than one question, so the 👍 may be ambiguous; ask if unsure."

// What the agent gets for a 👍 on this reply: a message that asks more than one question says so.
export function goAheadText(replyText: string): string {
  return questionCount(replyText) > 1 ? `${GO_AHEAD_TEXT} ${AMBIGUOUS_NOTE}` : GO_AHEAD_TEXT
}

// Ids of prompts that are a 👍 on the reply they answer: the words match, and that reply holds a 👍.
// Older ones have the plain words only. A message the owner typed is never one of them.
export function goAheadPromptIds(messages: readonly Message[], thumbed: (messageId: string) => boolean): Set<string> {
  const byId = new Map(messages.map((message) => [message.id, message]))
  const ids = new Set<string>()
  for (const message of messages) {
    if (message.kind !== "prompt" || message.replyTo === undefined || message.lead !== undefined || message.images !== undefined) continue
    const target = byId.get(message.replyTo)
    if (target?.kind !== "reply" || !thumbed(target.id)) continue
    if (message.text === GO_AHEAD_TEXT || message.text === goAheadText(target.text)) ids.add(message.id)
  }
  return ids
}
