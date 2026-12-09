import type { Message } from "../../src/shared/types.js"
import { isSeenTime, isUnreadMessage, type ReadState } from "../../src/shared/unread.js"

export const MAX_READ_UPDATES = 1000

// What this browser marked seen, which may be ahead of the server for a moment.
export type LocalSeen = (spaceId: string) => string | null

function later(a: string | null | undefined, b: string | null | undefined): string | null {
  const x = a ?? null
  const y = b ?? null
  return x === null ? y : y === null || x > y ? x : y
}

function serverSeen(server: ReadState, id: string): string | null {
  return Object.hasOwn(server, id) ? server[id] : null
}

// When each space counts as seen: the later of this browser and the server, else the server's cutoff.
export function seenMap(ids: Iterable<string>, local: LocalSeen, server: ReadState, cutoff: string | null): Map<string, string> {
  const seen = new Map<string, string>()
  for (const id of ids) {
    const at = later(local(id), serverSeen(server, id)) ?? cutoff
    if (at !== null) seen.set(id, at)
  }
  return seen
}

// Spaces this browser has seen further than the server knows; sent so the server catches up.
export function readUpdates(ids: Iterable<string>, local: LocalSeen, server: ReadState): Record<string, string> {
  const updates = new Map<string, string>()
  for (const id of ids) {
    const mine = local(id)
    const theirs = serverSeen(server, id)
    if (isSeenTime(mine) && (theirs === null || mine > theirs)) updates.set(id, mine)
  }
  return Object.fromEntries([...updates].sort((a, b) => (a[1] < b[1] ? 1 : -1)).slice(0, MAX_READ_UPDATES))
}

// The server counts every stored message; a space seen here since then is recounted on what is loaded,
// which holds everything newer than what this browser saw.
export function unreadCounts(serverUnread: Readonly<Record<string, number>>, server: ReadState, cutoff: string | null, local: LocalSeen, loaded: readonly Message[]): Map<string, number> {
  const counts = new Map(Object.entries(serverUnread))
  for (const [id, count] of counts) {
    const mine = local(id)
    const theirs = serverSeen(server, id) ?? cutoff
    if (count === 0 || mine === null || (theirs !== null && theirs >= mine)) continue
    counts.set(id, loaded.filter((message) => message.workspaceId === id && isUnreadMessage(message, mine)).length)
  }
  return counts
}

export function totalUnread(counts: ReadonlyMap<string, number>): number {
  let total = 0
  for (const count of counts.values()) total += count
  return total
}
