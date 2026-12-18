export type SendPhase = "start" | "sent" | "failed"

// The draft without one piece of it (a sent text), when that piece stands alone: whole, between line breaks or the ends.
// Text typed after it, on the same line, keeps it.
export function withoutSegment(stored: string, segment: string): string {
  if (segment === "") return stored
  for (let from = stored.indexOf(segment); from >= 0; from = stored.indexOf(segment, from + 1)) {
    const end = from + segment.length
    if (!(from === 0 || stored[from - 1] === "\n") || !(end === stored.length || stored[end] === "\n")) continue
    if (end < stored.length) return stored.slice(0, from) + stored.slice(end + 1)
    return from > 0 ? stored.slice(0, from - 1) : ""
  }
  return stored
}

// The saved draft: texts still going to the server (their bubbles show them), then what the box shows.
export function joinDraft(going: readonly string[], shown: string): string {
  return [...going, shown].filter((part) => part !== "").join("\n")
}

// The stored draft through a send. Without a bubble it is cleared at the start, so a box opened mid-send cannot send it again.
// A send shown as a bubble skips "start": the draft stays until "sent" (the server answered).
export function draftForSend(stored: string, sent: string, phase: SendPhase): string {
  switch (phase) {
    case "start":
      return stored === sent ? "" : stored
    case "sent":
      return withoutSegment(stored, sent)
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
