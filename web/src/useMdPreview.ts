import { useEffect, useState } from "react"
import { apiFetch } from "./apiFetch.js"
import { mdContentFrom, mdStateFrom, type MdContent, type MdState } from "./mdPreview.js"

// Kept for the page session; "not found" and failures are asked again next time.
const known = new Map<string, MdState>()

async function post(path: string, content: boolean): Promise<unknown> {
  const response = await apiFetch("/api/md-preview", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ path, content }) })
  return response.status >= 500 ? null : ((await response.json()) as unknown)
}

// Asks whether a local .md file may be previewed; hidden when it may not or the check fails.
export function useMdPreview(path: string): MdState {
  const [state, setState] = useState<MdState>(() => known.get(path) ?? { kind: "checking" })
  useEffect(() => {
    const hit = known.get(path)
    if (hit !== undefined) {
      setState(hit)
      return
    }
    let live = true
    setState({ kind: "checking" })
    post(path, false)
      .then((body) => {
        const answer: MdState = body === null ? { kind: "hidden" } : mdStateFrom(body)
        if (answer.kind === "ready" || answer.kind === "too_large") known.set(path, answer)
        if (live) setState(answer)
      })
      .catch(() => {
        if (live) setState({ kind: "hidden" })
      })
    return () => {
      live = false
    }
  }, [path])
  return state
}

// The file's text, read when the modal opens.
export function useMdContent(path: string): MdContent | null {
  const [content, setContent] = useState<MdContent | null>(null)
  useEffect(() => {
    let live = true
    post(path, true)
      .then((body) => {
        if (live) setContent(body === null ? { kind: "failed" } : mdContentFrom(body))
      })
      .catch(() => {
        if (live) setContent({ kind: "failed" })
      })
    return () => {
      live = false
    }
  }, [path])
  return content
}
