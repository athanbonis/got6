import type { Note, NoteHandover } from "./types.js"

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
