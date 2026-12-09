import { useCallback, useRef, useState } from "react"
import type { AppState } from "../../src/shared/types.js"
import { fetchMessagePage } from "./api.js"
import { EMPTY_HISTORY, isShown, pageAnchor, withPage, withState, type History } from "./history.js"

const PAGE_SIZE = 100
// A jump to an old message loads at most this many pages before giving up.
const MAX_JUMP_PAGES = 50

// spaceId null: Activity, across every space.
export interface MessageHistory {
  history: History
  loading: (spaceId: string | null) => boolean
  // Resolves false when nothing older could be loaded.
  loadOlder: (spaceId: string | null) => Promise<boolean>
  // Loads older pages of a space until the message is in; resolves whether it is.
  loadUntil: (spaceId: string, messageId: string) => Promise<boolean>
}

function keyOf(spaceId: string | null): string {
  return spaceId === null ? "" : `space:${spaceId}`
}

export function useMessageHistory(state: AppState | null): MessageHistory {
  const [merged, setMerged] = useState<{ from: AppState | null; history: History }>({ from: null, history: EMPTY_HISTORY })
  const [busy, setBusy] = useState<ReadonlySet<string>>(new Set())
  // Each new state is merged during render, so nothing shows a poll late.
  let current = merged
  if (state !== null && merged.from !== state) {
    current = { from: state, history: withState(merged.history, state) }
    setMerged(current)
  }
  const latest = useRef(current.history)
  latest.current = current.history
  const inFlight = useRef(new Set<string>())

  const loadOlder = useCallback(async (spaceId: string | null): Promise<boolean> => {
    const key = keyOf(spaceId)
    const anchor = pageAnchor(latest.current, spaceId)
    if (anchor === undefined || inFlight.current.has(key)) return false
    inFlight.current.add(key)
    setBusy(new Set(inFlight.current))
    const page = await fetchMessagePage(spaceId, anchor.id, PAGE_SIZE)
    inFlight.current.delete(key)
    setBusy(new Set(inFlight.current))
    // Only a page that still starts where the history does may extend it.
    if (page === null || pageAnchor(latest.current, spaceId)?.id !== anchor.id) return false
    latest.current = withPage(latest.current, spaceId, page)
    setMerged((now) => ({ ...now, history: withPage(now.history, spaceId, page) }))
    return true
  }, [])

  const loadUntil = useCallback(
    async (spaceId: string, messageId: string): Promise<boolean> => {
      for (let pages = 0; pages < MAX_JUMP_PAGES; pages++) {
        if (isShown(latest.current, spaceId, messageId)) break
        if (!(await loadOlder(spaceId))) break
      }
      return isShown(latest.current, spaceId, messageId)
    },
    [loadOlder],
  )

  const loading = useCallback((spaceId: string | null) => busy.has(keyOf(spaceId)), [busy])
  return { history: current.history, loading, loadOlder, loadUntil }
}
