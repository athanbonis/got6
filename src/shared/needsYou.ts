import { isQuietReply } from "./quietReply.js"
import { endsWithQuestion } from "./reply.js"
import { shownReplyText } from "./replyMarkers.js"
import type { Message, Reaction } from "./types.js"

// The one rule for "needs you", shared by the page and the lead's status. Agent-neutral.

// Replies the owner gave a ✅: settled, so they no longer wait.
export function acknowledgedIds(reactions: readonly Reaction[]): Set<string> {
  return new Set(reactions.filter((reaction) => reaction.emoji === "✅").map((reaction) => reaction.messageId))
}

// A message waits on the owner; acknowledged holds the ids of replies the owner gave a ✅.
export function waitsForYou(message: Message, acknowledged: ReadonlySet<string>): boolean {
  if (message.kind === "blocked") return true
  return message.kind === "reply" && !isQuietReply(message) && endsWithQuestion(shownReplyText(message.text)) && !acknowledged.has(message.id)
}

// The newest message to or from each pane, so an owner's prompt after a question settles it.
export function latestByPane(messages: readonly Message[]): Map<string, Message> {
  const latest = new Map<string, Message>()
  for (const message of messages) {
    const old = latest.get(message.paneId)
    if (!old || message.at >= old.at) latest.set(message.paneId, message)
  }
  return latest
}

export type OwnerWait = { kind: "asks"; count: number } | { kind: "blocked" } | { kind: "question" }

// Why an agent waits on the owner, or null: Allow / Deny asks waiting, blocked, or its latest message waits.
// answeredAt: when the lead queued a message for it; one after the question answers it, as a prompt would.
export function ownerWait(status: string, latest: Message | undefined, acknowledged: ReadonlySet<string>, asks = 0, answeredAt: string | null = null): OwnerWait | null {
  if (asks > 0) return { kind: "asks", count: asks }
  if (status === "blocked" || latest?.kind === "blocked") return { kind: "blocked" }
  if (latest === undefined || (answeredAt !== null && answeredAt >= latest.at)) return null
  return waitsForYou(latest, acknowledged) ? { kind: "question" } : null
}
