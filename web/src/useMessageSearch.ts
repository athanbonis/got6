import { useCallback, useEffect, useState } from "react"
import type { Message } from "../../src/shared/types.js"
import { searchMessages } from "./api.js"
import { queryKey, SERVER_HITS } from "./search.js"

const NO_MATCHES: readonly Message[] = []

// The server's matches per query, asked once each while the panel is open; a failed search shows no matches.
export function useMessageSearch(query: string, open: boolean): (query: string) => readonly Message[] | null {
  const [found, setFound] = useState<ReadonlyMap<string, readonly Message[]>>(new Map())
  const key = queryKey(query)
  const known = found.has(key)

  useEffect(() => {
    if (!open) setFound((current) => (current.size === 0 ? current : new Map()))
  }, [open])

  useEffect(() => {
    if (!open || key === "" || known) return
    const abort = new AbortController()
    void searchMessages(key, SERVER_HITS, abort.signal).then((messages) => {
      if (abort.signal.aborted) return
      setFound((current) => new Map(current).set(key, messages ?? NO_MATCHES))
    })
    return () => abort.abort()
  }, [open, key, known])

  return useCallback((typed: string) => found.get(queryKey(typed)) ?? null, [found])
}
