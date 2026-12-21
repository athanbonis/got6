import type { Got6NoteKind } from "./got6Notes.js"
import { markerEmojis } from "./markerText.js"
import type { Message } from "./types.js"

// The lead's quiet turns: a reply that is the marker alone (or with reaction emojis beside it), whatever it answers, has nothing for the owner. It is
// stored marked quiet and kept out of the owner's chat, unread, notifications, Talk, search, the phone and badges;
// the Activity page shows it muted. When it answers the owner's message the lead reacts to it first
// (src/shared/leadReact.ts), so that message does not look unanswered. Agent-neutral.

export const QUIET_MARKER = "(quiet)"

// The notes a quiet reply may answer: Got6's own news, never something the owner did or typed.
const QUIET_NOTES: readonly Got6NoteKind[] = ["wake", "notice", "question"]

export function isQuietText(text: string): boolean {
  return markerEmojis(text, QUIET_MARKER) !== null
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

// Also true for a stored reply whose text is the marker but whose quiet flag is unset (stored before the flag covered it).
export function isQuietReply(message: Message): boolean {
  return message.kind === "reply" && (message.quiet === true || isQuietText(message.text))
}

// The pane's latest message as the owner sees it: quiet replies, and the notes they answered, are skipped. A note with
// no quiet reply after it yet (the lead is still on it) is not skipped, so nothing slips in mid-turn. folded: the
// messages a handover line folds away (the ask, the notebook reply, the first message); Got6 wrote them, so they never
// count as newer than the reply the owner sees.
export function latestForOwner(messages: readonly Message[], paneId: string, folded?: ReadonlySet<string>): string | undefined {
  let skipping = false
  for (let index = messages.length - 1; index >= 0; index--) {
    const message = messages[index]
    if (message.paneId !== paneId) continue
    if (folded?.has(message.id) === true) continue
    if (isQuietReply(message)) {
      skipping = true
      continue
    }
    if (skipping && message.kind === "prompt" && (quietNote(message) || message.system === true || message.command === true)) continue
    return message.id
  }
  return undefined
}
