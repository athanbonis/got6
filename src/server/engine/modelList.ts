// A kind's model ids, read from a source and kept for a day. Agent-neutral: the kind gives the loader and the fixed list.
// Nothing is fetched until start(); until a load works, and whenever one fails, the last good list (or the fixed one) stays.

export interface ModelList {
  // The ids to offer now. Once started, a list older than the time to keep starts a fresh load in the background.
  ids: () => readonly string[]
  start: () => void
  // Loads now; one load at a time.
  refresh: () => Promise<void>
}

export interface ModelListDeps {
  fallback: readonly string[]
  // The ids, or null when the source did not give a usable list.
  load: () => Promise<readonly string[] | null>
  keepMs?: number
  // After a failed load, the wait before the next try.
  retryMs?: number
  now?: () => number
}

export const MODEL_LIST_KEEP_MS = 24 * 60 * 60 * 1000
export const MODEL_LIST_RETRY_MS = 60 * 60 * 1000

export function createModelList(deps: ModelListDeps): ModelList {
  const now = deps.now ?? Date.now
  const keepMs = deps.keepMs ?? MODEL_LIST_KEEP_MS
  const retryMs = deps.retryMs ?? MODEL_LIST_RETRY_MS
  let loaded: readonly string[] | null = null
  let nextAt = 0
  let started = false
  let running: Promise<void> | null = null

  const refresh = (): Promise<void> => {
    running ??= (async () => {
      let ids: readonly string[] | null = null
      try {
        ids = await deps.load()
      } catch {
        ids = null
      }
      if (ids !== null && ids.length > 0) {
        loaded = [...ids]
        nextAt = now() + keepMs
      } else {
        nextAt = now() + retryMs
      }
    })().finally(() => {
      running = null
    })
    return running
  }

  return {
    ids: () => {
      if (started && running === null && now() >= nextAt) void refresh()
      return loaded ?? deps.fallback
    },
    start: () => {
      if (started) return
      started = true
      void refresh()
    },
    refresh,
  }
}
