import type { Message } from "../../src/shared/types.js"

// The lead reply to read aloud now: the newest one that arrived after the page loaded and has not been seen.
// Replies that came in together are not all read; only the newest.
export function replyToSpeak(messages: readonly Message[], seen: ReadonlySet<string>, leadPaneId: string | null, after: string | null): Extract<Message, { kind: "reply" }> | null {
  if (leadPaneId === null) return null
  let newest: Extract<Message, { kind: "reply" }> | null = null
  for (const message of messages) {
    if (message.kind !== "reply" || message.paneId !== leadPaneId || seen.has(message.id)) continue
    if (after !== null && message.at <= after) continue
    if (newest === null || message.at >= newest.at) newest = message
  }
  return newest
}

// Several Got6 tabs: the first to claim a reply reads it, the others stay quiet.
export function claimReply(id: string, store: Pick<Storage, "getItem" | "setItem"> | null): boolean {
  if (store === null) return true
  try {
    if (store.getItem(CLAIM_KEY) === id) return false
    store.setItem(CLAIM_KEY, id)
  } catch {
    // Storage blocked: this tab reads it.
  }
  return true
}

const CLAIM_KEY = "got6.spokenReply"
