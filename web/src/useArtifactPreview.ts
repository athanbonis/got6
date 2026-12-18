import { useEffect, useState } from "react"
import { apiFetch } from "./apiFetch.js"
import { artifactStateFrom, type ArtifactState } from "./artifactKinds.js"

// Kept for the page session. "Not found" and failures are asked again next time, and so is a video, whose link lasts a day.
const known = new Map<string, ArtifactState>()

async function ask(path: string): Promise<ArtifactState> {
  try {
    const response = await apiFetch("/api/artifact-preview", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ path }) })
    return response.status >= 500 ? { kind: "hidden" } : artifactStateFrom(await response.json())
  } catch {
    return { kind: "hidden" }
  }
}

// Asks the server whether a phone may open a video or a folder; hidden when it may not or the check fails.
export function useArtifactPreview(path: string): ArtifactState {
  const [state, setState] = useState<ArtifactState>(() => known.get(path) ?? { kind: "checking" })
  useEffect(() => {
    const hit = known.get(path)
    if (hit !== undefined) {
      setState(hit)
      return
    }
    let live = true
    setState({ kind: "checking" })
    void ask(path).then((answer) => {
      if (answer.kind === "folder") known.set(path, answer)
      if (live) setState(answer)
    })
    return () => {
      live = false
    }
  }, [path])
  return state
}
