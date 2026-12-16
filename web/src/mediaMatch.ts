import { useSyncExternalStore } from "react"

// No pointer to hover with, at any width. A narrow desktop window is not touch.
export const NO_HOVER_QUERY = "(hover: none), (pointer: coarse)"

interface Watched {
  subscribe: (changed: () => void) => () => void
  matches: () => boolean
}

// One listener list per query: every message asks.
const watched = new Map<string, Watched>()

function watch(query: string): Watched {
  const known = watched.get(query)
  if (known) return known
  const list = window.matchMedia(query)
  const entry: Watched = {
    subscribe: (changed) => {
      list.addEventListener("change", changed)
      return () => list.removeEventListener("change", changed)
    },
    matches: () => list.matches,
  }
  watched.set(query, entry)
  return entry
}

export function noHover(): boolean {
  return watch(NO_HOVER_QUERY).matches()
}

export function useNoHover(): boolean {
  const { subscribe, matches } = watch(NO_HOVER_QUERY)
  return useSyncExternalStore(subscribe, matches)
}
