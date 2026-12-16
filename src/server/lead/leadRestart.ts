import { isOwnerPrompt, leadAnsweredIds } from "../../shared/leadReact.js"
import { QUIET_MARKER, isQuietReply } from "../../shared/quietReply.js"
import type { LeadReaction, Message } from "../../shared/types.js"

// How the lead starts after a handover: it checks quietly and writes to the owner only when there is something to say.

const MAX_LISTED = 3
const MAX_TEXT = 500

// The owner's messages with nothing shown after them: no reply the owner can see, and no 👍 or ✅. Oldest first.
export function unansweredByLead(messages: readonly Message[], reactions: readonly LeadReaction[], leadPaneId: string): Extract<Message, { kind: "prompt" }>[] {
  const answered = leadAnsweredIds(reactions)
  const open: Extract<Message, { kind: "prompt" }>[] = []
  for (const message of messages.toReversed()) {
    if (message.paneId !== leadPaneId) continue
    if (message.kind === "reply" && !isQuietReply(message)) break
    if (isOwnerPrompt(message) && !answered.has(message.id)) open.unshift(message)
  }
  return open
}

function quoted(text: string): string {
  const points = [...text.trim()]
  return points.length <= MAX_TEXT ? points.join("") : `${points.slice(0, MAX_TEXT).join("").trimEnd()} [cut]`
}

export const QUIET_START =
  "Your restart is not news for the owner. Check where things stand without telling them. " +
  `Write to the owner only if something changed, something needs them, something failed, or they asked something that is still unanswered. Otherwise reply with just ${QUIET_MARKER}: no "I've caught up" message. ` +
  `Messages the owner sends after this one get an answer as usual; never answer one of theirs with ${QUIET_MARKER} alone unless you gave it a 👍 or ✅.`

// The rule at the end of the lead's first message, with the owner's messages from before the handover (askedAt) that
// look unanswered.
export function leadQuietStart(messages: readonly Message[], reactions: readonly LeadReaction[], leadPaneId: string, askedAt: string): string {
  // An owner message of the same millisecond came before: once asked, the handover refuses theirs.
  const before = messages.filter((message) => message.at < askedAt || (message.at === askedAt && isOwnerPrompt(message)))
  const open = unansweredByLead(before, reactions, leadPaneId).slice(-MAX_LISTED)
  if (open.length === 0) return QUIET_START
  return `${QUIET_START}\n\nThe owner got no answer to this yet. Answer it now if it still needs one:\n\n${open.map((message) => quoted(message.text)).join("\n\n")}`
}
