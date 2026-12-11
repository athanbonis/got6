import type { HistoryStarts, Message, MessagePage } from "../../shared/types.js"
import { isUnreadMessage, seenFor, type ReadState } from "../../shared/unread.js"

export const RECENT_IN_STATE = 200
export const UNREAD_IN_STATE = 200
export const PAGE_SIZE = 100
export const MAX_PAGE_SIZE = 200

export interface WindowLimits {
  recent: number
  unread: number
}

export interface MessageWindow {
  messages: Message[]
  unread: Record<string, number>
  readCutoff: string | null
  history: HistoryStarts
}

const DEFAULT_LIMITS: WindowLimits = { recent: RECENT_IN_STATE, unread: UNREAD_IN_STATE }

// The newest message left out of the recent window; null when every message is in it.
export function readCutoff(all: readonly Message[], recent: number = RECENT_IN_STATE): string | null {
  return all.length > recent ? all[all.length - recent - 1].at : null
}

// What the derived views need from each pane, wherever it sits in the history.
function paneIndexes(all: readonly Message[]): number[] {
  const first = new Map<string, number>()
  const last = new Map<string, number>()
  const lastPrompt = new Map<string, number>()
  const lastReply = new Map<string, number>()
  all.forEach((message, index) => {
    if (!first.has(message.paneId)) first.set(message.paneId, index)
    last.set(message.paneId, index)
    if (message.kind === "prompt") lastPrompt.set(message.paneId, index)
    if (message.kind === "reply") lastReply.set(message.paneId, index)
  })
  return [...first.values(), ...last.values(), ...lastPrompt.values(), ...lastReply.values()]
}

// The time of the oldest kept message with every later one kept; null when all of them are kept.
function keptFrom(indexes: readonly number[], kept: ReadonlySet<number>, all: readonly Message[]): string | null {
  let at = indexes.length
  while (at > 0 && kept.has(indexes[at - 1])) at--
  if (at === 0) return null
  return at < indexes.length ? all[indexes[at]].at : all[indexes[indexes.length - 1]].at
}

// The messages the state carries, in stored order, with unread counts over all of them.
export function messageWindow(all: readonly Message[], read: ReadState, limits: WindowLimits = DEFAULT_LIMITS): MessageWindow {
  const kept = new Set<number>()
  for (let index = Math.max(0, all.length - limits.recent); index < all.length; index++) kept.add(index)
  for (const index of paneIndexes(all)) kept.add(index)
  const cutoff = readCutoff(all, limits.recent)
  const unread: Record<string, number> = {}
  const unreadIndexes: number[] = []
  const bySpace = new Map<string, number[]>()
  all.forEach((message, index) => {
    const list = bySpace.get(message.workspaceId) ?? []
    list.push(index)
    bySpace.set(message.workspaceId, list)
    if (!isUnreadMessage(message, seenFor(read, cutoff, message.workspaceId))) return
    unread[message.workspaceId] = (unread[message.workspaceId] ?? 0) + 1
    unreadIndexes.push(index)
  })
  for (const index of unreadIndexes.slice(-limits.unread)) kept.add(index)
  const spaces: Record<string, string> = {}
  for (const [workspaceId, indexes] of bySpace) {
    const from = keptFrom(indexes, kept, all)
    if (from !== null) spaces[workspaceId] = from
  }
  const allIndexes = all.map((_, index) => index)
  return {
    messages: [...kept].sort((a, b) => a - b).map((index) => all[index]),
    unread,
    readCutoff: cutoff,
    history: { all: keptFrom(allIndexes, kept, all), spaces },
  }
}

// Up to limit messages before `before` (or the newest), in one space or all; null when `before` is not a message there.
export function messagePage(all: readonly Message[], query: { space: string | null; before: string | null; limit: number }): MessagePage | null {
  const { space, before, limit } = query
  const inScope = (message: Message): boolean => space === null || message.workspaceId === space
  let end = all.length
  if (before !== null) {
    end = all.findIndex((message) => message.id === before)
    if (end === -1 || !inScope(all[end])) return null
  }
  const found: Message[] = []
  let index = end - 1
  for (; index >= 0 && found.length < limit; index--) {
    if (inScope(all[index])) found.push(all[index])
  }
  let more = false
  for (; index >= 0 && !more; index--) more = inScope(all[index])
  return { messages: found.reverse(), more }
}
