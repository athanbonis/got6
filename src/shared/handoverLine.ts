import type { HandoverIssue, Note, NoteHandover } from "./types.js"

// Tokens as "102k"; null for an unknown or non-positive count.
export function tokensShort(tokens: number | null): string | null {
  return tokens === null || !Number.isFinite(tokens) || tokens <= 0 ? null : `${Math.max(1, Math.round(tokens / 1000))}k`
}

// The one quiet line for a handover or a compaction; the "Open notebook" link is added by the view.
export function handoverLineText(handover: NoteHandover): string {
  const verb = handover.kind === "compact" ? "Compacted" : "Handed over"
  const size = tokensShort(handover.tokens)
  return `${verb}${size === null ? "" : ` at ${size}`} · notebook saved`
}

// A cut notebook is no failure: the lead carries on, so it has no line. The issue stays on the note.
const RESTART_ISSUES: Record<Exclude<HandoverIssue, "cut">, string> = {
  odd: "Lead restarted, but its notebook reply had none of the usual headings",
  old: "Lead restarted from an older notebook",
  none: "Lead restarted without a notebook",
}

// The line for the lead's restart in its own chat; null after a good one, which shows nothing.
export function leadRestartText(handover: Pick<NoteHandover, "kind" | "issue">): string | null {
  return handover.kind !== "handover" || handover.issue === undefined || handover.issue === "cut" ? null : (RESTART_ISSUES[handover.issue] ?? "Lead restarted, but something went wrong with its notebook")
}

// A handover of the lead that went well: kept in the notes, as it folds messages away, but shown as no line in its chat.
export function isGoodRestart(note: { handover?: Pick<NoteHandover, "kind" | "issue"> }): boolean {
  return note.handover?.kind === "handover" && leadRestartText(note.handover) === null
}

// Context tokens from a reading's percent and window size; null when either is unknown.
export function readingTokens(reading: { contextPercent: number | null; contextSize: number | null } | null): number | null {
  if (reading === null || reading.contextPercent === null || reading.contextSize === null) return null
  const tokens = Math.round((reading.contextPercent / 100) * reading.contextSize)
  return tokens > 0 ? tokens : null
}

// Ids of the messages that handover lines fold away: the ask, the notebook reply and the first message.
export function foldedReplyIds(notes: readonly Note[]): Set<string> {
  const ids = new Set<string>()
  for (const note of notes) for (const id of note.handover?.foldIds ?? []) ids.add(id)
  return ids
}

// The notes the chat shows. An "Asked X to update its notebook" note is folded into the handover line that follows it
// (the next ask or handover note of the same agent); a cancelled or unfinished handover keeps its note.
export function visibleNotes(notes: readonly Note[]): Note[] {
  return notes.filter((note, index) => {
    if (note.handover?.kind !== "ask") return true
    const next = notes.slice(index + 1).find((later) => later.paneId === note.paneId && (later.handover?.kind === "ask" || later.handover?.kind === "handover"))
    return next?.handover?.kind !== "handover"
  })
}

// The old session's reply may still take a 👍 when the session now in the pane is reached from it by Got6's own handovers
// alone (each note names the session it ended and the one it started); any other replacement, or an unknown link, is not.
// Nothing but Got6's own handover messages may have come since (the caller checks the latest).
export function handedOverTo(notes: readonly Note[], paneId: string, from: string, current: string): boolean {
  let session = from
  for (let step = 0; step < 50 && session !== current; step++) {
    const next = notes.find((note) => note.paneId === paneId && note.handover?.kind === "handover" && note.handover.sessionId === session)?.handover?.toSessionId
    if (next === undefined) return false
    session = next
  }
  return session === current
}
