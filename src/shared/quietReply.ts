import type { Got6NoteKind } from "./got6Notes.js"
import type { Message } from "./types.js"

// The lead's quiet turns: a reply to Got6's own note (wake, notice, question) that has nothing for the owner is the
// marker alone. It is stored marked quiet and kept out of the owner's chat, unread, notifications, Talk and badges;
// the Activity page shows it muted. A reply to the owner's own message is never quiet. Agent-neutral.

export const QUIET_MARKER = "(quiet)"

// The notes a quiet reply may answer: Got6's own news, never something the owner did or typed.
const QUIET_NOTES: readonly Got6NoteKind[] = ["wake", "notice", "question"]

export function isQuietText(text: string): boolean {
  return text.trim().toLowerCase() === QUIET_MARKER
}

// The prompts a new reply from this pane answers: every one since the pane's previous reply, oldest first.
export function promptsSinceReply(messages: readonly Message[], paneId: string): Extract<Message, { kind: "prompt" }>[] {
  const found: Extract<Message, { kind: "prompt" }>[] = []
  for (let index = messages.length - 1; index >= 0; index--) {
    const message = messages[index]
    if (message.paneId !== paneId) continue
    if (message.kind === "reply") break
    if (message.kind === "prompt") found.unshift(message)
  }
  return found
}

// Quiet only when the reply is the marker and it answers those notes alone: with anything else among them (the
// owner's message, a held job, a card answer), the reply is stored and shown as written.
export function isQuietReplyTo(text: string, answered: readonly Extract<Message, { kind: "prompt" }>[]): boolean {
  if (!isQuietText(text)) return false
  const quietNote = (prompt: Extract<Message, { kind: "prompt" }>): boolean => prompt.source === "got6" && prompt.ownerText === undefined && prompt.noteKind !== undefined && QUIET_NOTES.includes(prompt.noteKind)
  if (!answered.some(quietNote)) return false
  return answered.every((prompt) => quietNote(prompt) || prompt.system === true || prompt.command === true)
}

export function isQuietReply(message: Message): boolean {
  return message.kind === "reply" && message.quiet === true
}
