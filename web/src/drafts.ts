import { textAfterSend } from "./derive.js"

export type SendPhase = "start" | "sent" | "failed"

// The stored draft through a send. It is cleared at the start, so a box opened mid-send cannot send it again.
export function draftForSend(stored: string, sent: string, phase: SendPhase): string {
  switch (phase) {
    case "start":
      return stored === sent ? "" : stored
    case "sent":
      return textAfterSend(stored, sent)
    case "failed":
      if (stored === "") return sent
      return stored.startsWith(sent) ? stored : `${sent}\n${stored}`
    default:
      phase satisfies never
      return stored
  }
}

// Text typed to one agent (the lead's chat) never shows up for another.
export function drawerDraftKey(paneId: string): string {
  return `drawer:${paneId}`
}

// The draft keys of the boxes on screen: the open channel's and the lead's chat.
export function openComposerKeys(openSpaceId: string | null, chatPaneIds: readonly string[]): string[] {
  const chats = chatPaneIds.map(drawerDraftKey)
  return openSpaceId === null ? chats : [openSpaceId, ...chats]
}

// A failed send reopens the box on screen with the text it got back. A box still mounted keeps its own text.
export function reopensComposer(key: string, phase: SendPhase, stillOpen: boolean, openKeys: readonly string[]): boolean {
  return phase === "failed" && !stillOpen && openKeys.includes(key)
}

// The draft keys worth keeping: live spaces and the drawers of live agents.
export function draftKeys(spaceIds: readonly string[], paneIds: readonly string[]): string[] {
  return [...spaceIds, ...paneIds.map(drawerDraftKey)]
}

export function pruneDrafts(drafts: Map<string, string>, liveIds: readonly string[]): void {
  for (const id of [...drafts.keys()]) if (!liveIds.includes(id)) drafts.delete(id)
}

// Per channel, the message the next send replies to; kept beside that channel's draft.
export type ReplyTargets = Readonly<Record<string, string>>

export function withReplyTarget(targets: ReplyTargets, spaceId: string, messageId: string | null): ReplyTargets {
  const next: Record<string, string> = { ...targets }
  if (messageId === null) delete next[spaceId]
  else next[spaceId] = messageId
  return next
}

// Message ids are unique, so this clears only the channel the reply was sent from.
export function withoutSentReply(targets: ReplyTargets, messageId: string): ReplyTargets {
  const spaceId = Object.keys(targets).find((id) => targets[id] === messageId)
  return spaceId === undefined ? targets : withReplyTarget(targets, spaceId, null)
}

export function pruneReplyTargets(targets: ReplyTargets, liveIds: readonly string[]): ReplyTargets {
  return Object.fromEntries(Object.entries(targets).filter(([spaceId]) => liveIds.includes(spaceId)))
}

// The field may be gone by the time its save succeeds, so the stored text is cleared by id.
export function clearOnSaved(drafts: Map<string, string>, id: string, ok: boolean): void {
  if (ok) drafts.delete(id)
}
