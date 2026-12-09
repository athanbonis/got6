import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react"
import type { AppState, Message, Space } from "../../src/shared/types.js"
import { saveReadState, markSpaceUnread } from "./api.js"
import { seenUpdatesForAll } from "./activityFilter.js"
import { newDividerId } from "./chatRows.js"
import { shouldMarkSeen } from "./derive.js"
import { spaceMessages as shownInSpace, type History } from "./history.js"
import { readLastSeen, writeLastSeen } from "./lastSeen.js"
import { holdAfterMark, holdOnOpen, localSeenAfterUnread, mayMarkSeen } from "./markUnread.js"
import { readUpdates, seenMap, totalUnread, unreadCounts } from "./unread.js"

const NO_COUNTS: Readonly<Record<string, number>> = {}
const NO_READ_STATE: Readonly<Record<string, string>> = {}

type NewMarker = { spaceId: string; id: string | null }

export interface ReadStateInput {
  state: AppState | null
  spaces: Space[]
  // Every message loaded this visit, oldest first.
  messages: Message[]
  history: History
  // Everything loaded, for Unread and Mark all read.
  loadedActivity: Message[]
  currentSpaceId: string | null
  // The channel shown now, if any.
  openId: string | null
  // The open space, as of the last commit; read after awaits.
  openSpaceId: RefObject<string | null>
  spaceMessages: Message[]
  visible: boolean
  refresh: () => Promise<void>
}

export interface ReadState {
  lastSeen: Map<string, string>
  unreadBySpace: Map<string, number>
  activityUnread: number
  newMarker: NewMarker | null
  markUnread: (spaceId: string, beforeMessageId?: string) => Promise<void>
  markAllRead: () => void
}

function newest(ats: string[]): string | null {
  return ats.reduce<string | null>((max, at) => (max === null || at > max ? at : max), null)
}

// What this browser has seen, what the server says was seen, and the unread counts from both.
export function useReadState(input: ReadStateInput): ReadState {
  const { state, spaces, messages, history, loadedActivity, currentSpaceId, openId, openSpaceId, spaceMessages, visible, refresh } = input
  const [seen, setSeen] = useState<Record<string, string>>({})
  const [newMarker, setNewMarker] = useState<NewMarker | null>(null)
  // The open space the user marked unread; not marked seen again until it is left.
  const [heldUnread, setHeldUnread] = useState<string | null>(null)

  const serverUnread = state?.unread ?? NO_COUNTS
  const serverSeen = state?.readState ?? NO_READ_STATE
  const localSeen = (id: string): string | null => seen[id] ?? readLastSeen(id)
  const spaceIds = new Set([...spaces.map((space) => space.id), ...messages.map((message) => message.workspaceId), ...Object.keys(serverUnread), ...Object.keys(serverSeen)])
  const lastSeen = seenMap(spaceIds, localSeen, serverSeen, state?.readCutoff ?? null)
  const unreadBySpace = unreadCounts(serverUnread, serverSeen, state?.readCutoff ?? null, localSeen, messages)
  const activityUnread = totalUnread(unreadBySpace)
  const seenUpTo = newest(spaceMessages.map((message) => message.at))

  // Fixed when the channel opens, before it is marked seen, so arriving messages do not move it.
  if (openId === null ? newMarker !== null : newMarker?.spaceId !== openId) {
    setNewMarker(openId === null ? null : { spaceId: openId, id: newDividerId(spaceMessages, lastSeen.get(openId) ?? null) })
  }

  // Layout effect: the badges update before the opened channel is painted.
  useLayoutEffect(() => setHeldUnread((held) => holdOnOpen(held, currentSpaceId)), [currentSpaceId])

  useLayoutEffect(() => {
    if (currentSpaceId === null || seenUpTo === null) return
    if (!mayMarkSeen(heldUnread, currentSpaceId)) return
    if (!shouldMarkSeen(visible, seenUpTo, seen[currentSpaceId] ?? readLastSeen(currentSpaceId))) return
    writeLastSeen(currentSpaceId, seenUpTo)
    setSeen((prev) => ({ ...prev, [currentSpaceId]: seenUpTo }))
  }, [currentSpaceId, seenUpTo, seen, visible, heldUnread])

  // The server keeps read state for every browser; this one tells it what it saw, and retries on the next poll.
  const readSaving = useRef<Promise<void> | null>(null)
  useEffect(() => {
    if (state === null || readSaving.current !== null) return
    const updates = readUpdates(spaceIds, localSeen, serverSeen)
    if (Object.keys(updates).length === 0) return
    readSaving.current = saveReadState(updates).then(async (saved) => {
      readSaving.current = null
      if (saved) await refresh()
    })
  }, [state, seen])

  // Waits for a save in flight, so it cannot land after the move back and undo it.
  const markUnread = async (spaceId: string, beforeMessageId?: string): Promise<void> => {
    await readSaving.current
    const result = await markSpaceUnread(spaceId, beforeMessageId)
    if (!result.ok) return
    const at = localSeenAfterUnread(result.seen)
    writeLastSeen(spaceId, at)
    setSeen((prev) => ({ ...prev, [spaceId]: at }))
    setHeldUnread((held) => holdAfterMark(held, spaceId, openSpaceId.current))
    if (spaceId === openSpaceId.current) setNewMarker({ spaceId, id: newDividerId(shownInSpace(history, spaceId), at) })
    await refresh()
  }

  const markAllRead = () => {
    const updates = seenUpdatesForAll(loadedActivity, lastSeen)
    for (const [spaceId, at] of Object.entries(updates)) writeLastSeen(spaceId, at)
    setSeen((prev) => ({ ...prev, ...updates }))
  }

  return { lastSeen, unreadBySpace, activityUnread, newMarker, markUnread, markAllRead }
}
