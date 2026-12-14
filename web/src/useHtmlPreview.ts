import { useEffect, useState } from "react"
import { apiFetch } from "./apiFetch.js"
import { previewStateFrom, type PreviewState } from "./htmlPreview.js"
import { createPreviewCache } from "./previewCache.js"

// Kept for the page session, so a long history asks once per page, not once per mount.
const cache = createPreviewCache()

// The route's answer, or null when there was none (network down, server error).
async function ask(path: string): Promise<PreviewState | null> {
  const response = await apiFetch("/api/html-preview", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ path }) })
  if (response.status >= 500) return null
  return previewStateFrom(await response.json(), window.location.origin)
}

// Asks the server whether a local page may be previewed; hidden when it may not or the check fails.
export function useHtmlPreview(path: string): PreviewState {
  const [state, setState] = useState<PreviewState>(() => cache.get(path) ?? { kind: "checking" })
  useEffect(() => {
    const known = cache.get(path)
    if (known !== null) {
      setState(known)
      return
    }
    let live = true
    setState({ kind: "checking" })
    void cache.load(path, () => ask(path)).then((answer) => {
      if (live) setState(answer)
    })
    return () => {
      live = false
    }
  }, [path])
  return state
}
