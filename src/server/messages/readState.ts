import { mkdir } from "node:fs/promises"
import path from "node:path"
import { isRecord } from "../../shared/guards.js"
import type { Message } from "../../shared/types.js"
import { isSeenTime, seenFor, type ReadState } from "../../shared/unread.js"
import { readOptional, writeAtomically } from "../core/folders.js"

export const MAX_READ_ENTRIES = 1000
const MAX_SPACE_ID = 200
const READ_FILE = "read-state.json"

// Space id to time; null when any entry is malformed or there are too many.
export function parseReadUpdates(value: unknown): Record<string, string> | null {
  if (!isRecord(value)) return null
  const entries = Object.entries(value)
  if (entries.length > MAX_READ_ENTRIES) return null
  for (const [id, at] of entries) {
    if (id === "" || id.length > MAX_SPACE_ID || !isSeenTime(at)) return null
  }
  return Object.fromEntries(entries.filter((entry): entry is [string, string] => isSeenTime(entry[1])))
}

// Never moves a space back; keeps the most recently seen spaces when over the cap. Null when nothing changes.
export function mergeRead(current: ReadState, updates: ReadState, max: number = MAX_READ_ENTRIES): Record<string, string> | null {
  // A Map, so an id such as "__proto__" stays plain data.
  const next = new Map(Object.entries(current))
  let changed = false
  for (const [id, at] of Object.entries(updates)) {
    const seen = next.get(id)
    if (seen !== undefined && seen >= at) continue
    next.set(id, at)
    changed = true
  }
  if (!changed) return null
  const entries = [...next]
  if (entries.length <= max) return Object.fromEntries(entries)
  return Object.fromEntries(entries.sort((a, b) => (a[1] < b[1] ? 1 : a[1] > b[1] ? -1 : 0)).slice(0, max))
}

// Mark unread: the read point just before a message, so it counts again.
// Without a message id, the space's newest agent message. Null when there is no such message.
export function unreadPoint(messages: readonly Message[], spaceId: string, beforeMessageId: string | undefined): string | null {
  const inSpace = messages.filter((message) => message.workspaceId === spaceId)
  const target = beforeMessageId === undefined ? inSpace.filter((message) => message.kind !== "prompt").at(-1) : inSpace.find((message) => message.id === beforeMessageId)
  if (target === undefined) return null
  const time = Date.parse(target.at)
  return Number.isFinite(time) ? new Date(time - 1).toISOString() : null
}

// The only way a space moves back; null when it already stands at or before that point.
// A space with no entry stands at the cutoff (null: nothing read).
export function moveBack(current: ReadState, cutoff: string | null, spaceId: string, at: string): Record<string, string> | null {
  const next = new Map(Object.entries(current))
  const seen = next.get(spaceId) ?? cutoff
  if (seen === null || seen <= at) return null
  next.set(spaceId, at)
  return Object.fromEntries(next)
}

function parseFile(raw: string | null): Record<string, string> {
  try {
    const parsed: unknown = JSON.parse(raw ?? "")
    if (!isRecord(parsed) || !isRecord(parsed.seen)) return {}
    const valid = Object.entries(parsed.seen).filter((entry): entry is [string, string] => entry[0] !== "" && entry[0].length <= MAX_SPACE_ID && isSeenTime(entry[1]))
    return mergeRead({}, Object.fromEntries(valid)) ?? {}
  } catch {
    return {}
  }
}

export interface ReadStateStore {
  get(): ReadState
  merge(updates: ReadState): Promise<void>
  // Moves one space back; resolves to where it now stands, null when nothing in it is read.
  markUnread(spaceId: string, at: string, cutoff: string | null): Promise<string | null>
}

function createReadState(initial: Record<string, string>, save: (seen: Record<string, string>) => Promise<void>): ReadStateStore {
  let seen = initial
  let queue: Promise<unknown> = Promise.resolve()
  const queued = <T,>(write: () => Promise<T>): Promise<T> => {
    const done = queue.then(write)
    queue = done.catch(() => undefined)
    return done
  }
  return {
    get: () => seen,
    merge(updates) {
      return queued(async () => {
        const next = mergeRead(seen, updates)
        if (next === null) return
        await save(next)
        seen = next
      })
    },
    markUnread(spaceId, at, cutoff) {
      return queued(async () => {
        const next = moveBack(seen, cutoff, spaceId, at)
        if (next !== null) {
          await save(next)
          seen = next
        }
        return seenFor(seen, cutoff, spaceId)
      })
    },
  }
}

export function createMemoryReadState(): ReadStateStore {
  return createReadState({}, async () => undefined)
}

export async function openReadState(dir: string): Promise<ReadStateStore> {
  await mkdir(dir, { recursive: true })
  const file = path.join(dir, READ_FILE)
  return createReadState(parseFile(await readOptional(file)), (seen) => writeAtomically(file, JSON.stringify({ seen })))
}
