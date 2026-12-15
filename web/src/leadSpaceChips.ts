import { createContext } from "react"
import type { DoneEntry } from "../../src/shared/leadDone.js"
import type { Message, Space } from "../../src/shared/types.js"

// The Lead chat's space chips: which spaces a lead message is about, from what the lead's tool calls in that turn targeted
// (the Done feed: space and agent targets carry their space). The message's words are never read.

export interface SpaceChip {
  id: string
  label: string
  emoji: string | null
}

// The first MAX_CHIPS spaces; more: how many were left out.
export interface ChipSet {
  chips: SpaceChip[]
  more: number
}

export const MAX_CHIPS = 2

// The Done feed's spaces in (from, to]; each once, in the order touched.
function doneSpaces(timed: readonly { at: number; entry: DoneEntry }[], from: number, to: number, byId: ReadonlyMap<string, Space>, deskId: string | null): string[] {
  const ids: string[] = []
  if (!Number.isFinite(to)) return ids
  for (const { at, entry } of timed) {
    if (at <= from || at > to) continue
    for (const target of entry.targets) {
      const id = target.workspaceId
      if (id !== null && id !== deskId && byId.has(id) && !ids.includes(id)) ids.push(id)
    }
  }
  return ids
}

// A reply's own list of spaces when it has one; else its turn is what happened after the message before it (anyone's) up to its own time.
export function messageSpaces(messages: readonly Message[], entries: readonly DoneEntry[], spaces: readonly Space[], deskId: string | null): Map<string, ChipSet> {
  const byId = new Map(spaces.map((space) => [space.id, space]))
  const timed = entries.flatMap((entry) => {
    const at = Date.parse(entry.at)
    return Number.isFinite(at) ? [{ at, entry }] : []
  })
  const sorted = [...messages].sort((a, b) => Date.parse(a.at) - Date.parse(b.at))
  const out = new Map<string, ChipSet>()
  let from = Number.NEGATIVE_INFINITY
  for (const message of sorted) {
    const to = Date.parse(message.at)
    if (message.kind === "reply" && message.quiet !== true) {
      // Stored on the reply when its turn ended (reads included); older replies have none and fall back to the Done feed.
      const ids = message.spaces !== undefined ? [...new Set(message.spaces)].filter((id) => id !== deskId && byId.has(id)) : doneSpaces(timed, from, to, byId, deskId)
      if (ids.length > 0) {
        const chips = ids.slice(0, MAX_CHIPS).map((id): SpaceChip => {
          const space = byId.get(id)
          return { id, label: space?.label ?? id, emoji: space?.emoji ?? null }
        })
        out.set(message.id, { chips, more: ids.length - chips.length })
      }
    }
    if (Number.isFinite(to)) from = Math.max(from, to)
  }
  return out
}

// What the Lead chat's messages are about, and how to open a space; empty anywhere else.
export interface LeadSpaceChips {
  sets: ReadonlyMap<string, ChipSet>
  open: (spaceId: string) => void
}

export const LeadSpaceChipsContext = createContext<LeadSpaceChips | null>(null)
