import type { Got6NoteKind } from "./got6Notes.js"
import type { Message } from "./types.js"

// The lead's quiet turns: a reply to Got6's own note (wake, notice, question) that has nothing for the owner is the
// marker alone. It is stored marked quiet and kept out of the owner's chat, unread, notifications, Talk and badges;
// the Activity page shows it muted. A reply to the owner's own message is quiet only when the lead put a reaction on
// that message first (src/shared/leadReact.ts): the reaction is the answer. Agent-neutral.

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

function quietNote(prompt: Extract<Message, { kind: "prompt" }>): boolean {
  return prompt.source === "got6" && prompt.ownerText === undefined && prompt.noteKind !== undefined && QUIET_NOTES.includes(prompt.noteKind)
}

// Quiet only when the reply is the marker and it answers those notes, or owner's messages the lead reacted to, alone:
// with anything else among them (an owner's message with no reaction, a held job, a card answer), the reply is stored
// and shown as written.
export function isQuietReplyTo(text: string, answered: readonly Extract<Message, { kind: "prompt" }>[], reacted: ReadonlySet<string> = new Set()): boolean {
  if (!isQuietText(text)) return false
  const settled = (prompt: Extract<Message, { kind: "prompt" }>): boolean => quietNote(prompt) || reacted.has(prompt.id)
  if (!answered.some(settled)) return false
  return answered.every((prompt) => settled(prompt) || prompt.system === true || prompt.command === true)
}

// What the lead heard in the notes it kept quiet about, kept with the quiet reply so the Activity page can show it.
// Got6's own instruction lines are left out; capped at HEARD_CHARS.
export const HEARD_CHARS = 1200

export function quietHeard(answered: readonly Extract<Message, { kind: "prompt" }>[]): string {
  const lines = answered
    .filter((prompt) => prompt.source === "got6" && prompt.noteKind !== undefined && QUIET_NOTES.includes(prompt.noteKind))
    .flatMap((prompt) => prompt.text.split("\n"))
    .filter((line) => !line.trim().toLowerCase().endsWith(QUIET_MARKER) && !line.startsWith("read_reply only"))
  const text = lines.join("\n").trim()
  return text.length <= HEARD_CHARS ? text : `${text.slice(0, HEARD_CHARS).trimEnd()} [cut]`
}

export function isQuietReply(message: Message): boolean {
  return message.kind === "reply" && message.quiet === true
}

// The pane's latest message as the owner sees it: quiet replies, and the notes they answered, are skipped. A note with
// no quiet reply after it yet (the lead is still on it) is not skipped, so nothing slips in mid-turn.
export function latestForOwner(messages: readonly Message[], paneId: string): string | undefined {
  let skipping = false
  for (let index = messages.length - 1; index >= 0; index--) {
    const message = messages[index]
    if (message.paneId !== paneId) continue
    if (isQuietReply(message)) {
      skipping = true
      continue
    }
    if (skipping && message.kind === "prompt" && (quietNote(message) || message.system === true || message.command === true)) continue
    return message.id
  }
  return undefined
}
