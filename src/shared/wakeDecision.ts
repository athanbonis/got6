import { parseDigest } from "./digest.js"
import { isRunningReply } from "./agentGuidance.js"

// Whether an agent's reply wakes the lead: a digest block (any of its four statuses), or, with no whole block,
// a question to the owner as a safe fallback. Everything else is stored and read on demand.

// A sentence ending in "?" outside code blocks and inline code.
export function hasQuestion(text: string): boolean {
  const plain = text.replace(/```[\s\S]*?```/g, " ").replace(/`[^`\n]*`/g, " ")
  return /\?(?=\s|$|["')\]])/.test(plain)
}

export function wakesLead(text: string): boolean {
  return parseDigest(text) !== null || hasQuestion(text)
}

// A reply that answers the lead's own task wakes it when it is final (no helpers still running), whatever it says;
// an interim one, or one that answers something else, only on a digest or a question.
export function wakesLeadReply(reply: { text: string; interim?: boolean }, answersLead: boolean): boolean {
  if (answersLead && reply.interim !== true) return true
  return wakesLead(reply.text)
}

// A reply the agent marked as only "still running" (RUNNING_MARKER): held instead of waking the lead, unless it also
// has a digest or a question. The caller also wakes when an Allow / Deny waits. Unmarked replies are never held.
export function holdsReply(text: string): boolean {
  if (!isRunningReply(text)) return false
  const before = text.trimEnd().split("\n").slice(0, -1).join("\n")
  return !wakesLead(before)
}
