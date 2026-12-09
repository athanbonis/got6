import { QUESTION_END } from "./reply.js"
import type { Message } from "./types.js"

// An agent's question to the owner that nobody answered yet, in any reply since the last message to it, not only the latest. Agent-neutral.

const MAX_QUESTION = 120
// A question card shows the whole question and a short excerpt of what came before it.
export const MAX_CARD_QUESTION = 400
export const MAX_CARD_CONTEXT = 300

function capped(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text
}

// Markdown marks dropped, so the excerpt reads as plain text.
function plainLine(line: string): string {
  return line
    .replace(/^#+\s*/, "")
    .replace(/\*\*|__|`/g, "")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .trim()
}

function isFence(line: string): boolean {
  return line.startsWith("```") || line.startsWith("~~~")
}

// The tail of one long line, from a word start when one is near.
function tailOf(line: string, max: number): string {
  const tail = line.slice(line.length - (max - 1))
  const space = tail.indexOf(" ")
  return `…${space > 0 && space < 40 ? tail.slice(space + 1) : tail}`
}

// The last lines before the reply's last question, as plain text, at most max characters; code blocks left out.
export function questionContext(text: string, max = MAX_CARD_CONTEXT): string {
  const lines: string[] = []
  let inCode = false
  let lastQuestion = -1
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim()
    if (isFence(line)) inCode = !inCode
    if (isFence(line) || inCode || line === "") continue
    if (!line.startsWith(">") && !line.startsWith("#") && QUESTION_END.test(line)) lastQuestion = lines.length
    lines.push(plainLine(line))
  }
  const before = (lastQuestion < 0 ? lines : lines.slice(0, lastQuestion)).filter((line) => line !== "")
  const kept: string[] = []
  let size = -1
  for (const line of before.reverse()) {
    if (size + 1 + line.length > max) {
      if (kept.length === 0) kept.push(tailOf(line, max))
      break
    }
    kept.unshift(line)
    size += 1 + line.length
  }
  return kept.join("\n")
}

// Lines ending in "?" outside code blocks, quotes and headings: those are the agent asking, not quoting.
export function questionLines(text: string): string[] {
  const found: string[] = []
  let inCode = false
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim()
    if (line.startsWith("```") || line.startsWith("~~~")) {
      inCode = !inCode
      continue
    }
    if (inCode || line === "" || line.startsWith(">") || line.startsWith("#")) continue
    if (QUESTION_END.test(line)) found.push(line)
  }
  return found
}

// An interim reply (helpers still running) goes to the lead only when it asks: a question line, as above, which also
// covers a reply ending in a question under trailing code or markdown. Purely informational ones stay quiet.
export function interimAsks(text: string): boolean {
  return questionLines(text).length > 0
}

// The newest open question for the pane, or null. A prompt to it (the owner's or the lead's) settles what came before,
// and so does a lead message queued for it at answeredAt; a ✅ settles that reply.
export function openQuestion(messages: readonly Message[], paneId: string, acknowledged: ReadonlySet<string>, answeredAt: string | null = null): string | null {
  return openQuestionOf(messages, paneId, acknowledged, answeredAt)?.text ?? null
}

export interface OpenQuestion {
  // Cut short for one-line places.
  text: string
  // The whole question line as plain text, up to MAX_CARD_QUESTION, for a card.
  full: string
  // What the reply said just before it.
  context: string
  messageId: string
}

// The same, with the id of the reply that asks it.
export function openQuestionOf(messages: readonly Message[], paneId: string, acknowledged: ReadonlySet<string>, answeredAt: string | null = null): OpenQuestion | null {
  let question: string | null = null
  let questionText = ""
  let questionAt = ""
  let questionId = ""
  let settledAt = answeredAt ?? ""
  for (const message of messages) {
    if (message.paneId !== paneId) continue
    // An agent's own command (e.g. a compact) answers nothing.
    if (message.kind === "prompt" && message.command !== true && message.at >= settledAt) settledAt = message.at
    if (message.kind !== "reply" || acknowledged.has(message.id) || message.at < questionAt) continue
    const last = questionLines(message.text).at(-1)
    if (last === undefined) continue
    question = last
    questionText = message.text
    questionAt = message.at
    questionId = message.id
  }
  if (question === null || questionAt <= settledAt) return null
  return { text: capped(question, MAX_QUESTION), ...cardQuestion(question, questionText), messageId: questionId }
}

function cardQuestion(question: string, text: string): { full: string; context: string } {
  return { full: capped(plainLine(question), MAX_CARD_QUESTION), context: questionContext(text) }
}

// A card's question and context, from the reply that asks it; null when it asks nothing.
export function replyQuestion(text: string): { full: string; context: string } | null {
  const last = questionLines(text).at(-1)
  return last === undefined ? null : cardQuestion(last, text)
}
