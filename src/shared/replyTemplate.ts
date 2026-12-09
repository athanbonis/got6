import type { PastedRange } from "./pastedText.js"
import { REPLY_INSTRUCTION } from "./types.js"

// The reply template ("Reply the way you would to your tech lead on Slack…") is for agents; the lead's role text
// already carries its style. Messages to the lead lose a trailing copy of it, and nothing else.

const FIRST_SENTENCE = "Reply the way you would to your tech lead on Slack"

function escaped(word: string): string {
  return word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
}

// At the start of a line or after a sentence, through the end of the message; any whitespace between words.
const TRAILING = new RegExp(`(?:^|\\n|(?<=[.!?]))[ \\t]*${FIRST_SENTENCE.split(" ").map(escaped).join("\\s+")}\\b[\\s\\S]*$`, "i")

const squeezed = (value: string): string => value.replace(/\s+/g, " ").trim().toLowerCase()

// The text without a trailing template. A message that is only the template stays as it is.
export function withoutReplyTemplate(text: string): string {
  const match = TRAILING.exec(text)
  // Only Got6's own template, word for word: a sentence the owner wrote that merely starts the same way is kept.
  if (!match || !squeezed(match[0]).startsWith(squeezed(REPLY_INSTRUCTION))) return text
  const kept = text.slice(0, match.index).trimEnd()
  return kept.trim() === "" ? text : kept
}

// The same for a message with pastes: pastes inside the template go with it; one that runs into it keeps the text whole.
export function leadMessageText(text: string, pastes: readonly PastedRange[]): { text: string; pastes: PastedRange[] } {
  const kept = withoutReplyTemplate(text)
  if (kept === text) return { text, pastes: [...pastes] }
  if (pastes.some((paste) => paste.start < kept.length && paste.end > kept.length)) return { text, pastes: [...pastes] }
  return { text: kept, pastes: pastes.filter((paste) => paste.end <= kept.length) }
}
