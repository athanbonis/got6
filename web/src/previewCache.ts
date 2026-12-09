import type { PreviewState } from "./htmlPreview.js"

// Well under the hour a reused capability token is still good for, so a kept URL never outlives its token.
export const PREVIEW_CACHE_MS = 30 * 60 * 1000
// "Not found" is kept briefly: an agent often names a page before it has finished writing it.
export const NOT_FOUND_CACHE_MS = 10 * 1000
const MAX_ENTRIES = 1000

export interface PreviewCache {
  get(path: string): PreviewState | null
  // One request per path at a time; a failed request (null) is not kept, so the next mount asks again.
  load(path: string, ask: () => Promise<PreviewState | null>): Promise<PreviewState>
}

export function createPreviewCache(now: () => number = Date.now): PreviewCache {
  const answers = new Map<string, { state: PreviewState; at: number }>()
  const pending = new Map<string, Promise<PreviewState>>()
  const get = (path: string): PreviewState | null => {
    const hit = answers.get(path)
    if (hit === undefined) return null
    const keep = hit.state.kind === "not_found" ? NOT_FOUND_CACHE_MS : PREVIEW_CACHE_MS
    if (now() - hit.at < keep) return hit.state
    answers.delete(path)
    return null
  }
  return {
    get,
    load(path, ask) {
      const known = get(path)
      if (known !== null) return Promise.resolve(known)
      const asking = pending.get(path)
      if (asking !== undefined) return asking
      const request = ask()
        .catch(() => null)
        .then((state): PreviewState => {
          pending.delete(path)
          if (state === null) return { kind: "hidden" }
          if (answers.size >= MAX_ENTRIES) answers.clear()
          answers.set(path, { state, at: now() })
          return state
        })
      pending.set(path, request)
      return request
    },
  }
}
