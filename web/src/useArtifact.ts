import { useCallback, useEffect, useState } from "react"
import { artifactViewFrom, type ArtifactView } from "../../src/shared/artifactView.js"
import { apiFetch } from "./apiFetch.js"

export type ArtifactState = { kind: "loading" } | { kind: "missing" } | { kind: "failed" } | { kind: "ready"; view: ArtifactView }

// The stored artifact by id; reload() after a button was tapped.
export function useArtifact(id: string): { state: ArtifactState; reload: () => void } {
  const [state, setState] = useState<ArtifactState>({ kind: "loading" })
  const [round, setRound] = useState(0)
  useEffect(() => {
    let live = true
    void (async () => {
      try {
        const response = await apiFetch(`/api/artifacts/${encodeURIComponent(id)}`, { cache: "no-store" })
        if (response.status === 404) return live && setState({ kind: "missing" })
        const view = response.ok ? artifactViewFrom(await response.json()) : null
        if (live) setState(view === null ? { kind: "failed" } : { kind: "ready", view })
      } catch {
        if (live) setState({ kind: "failed" })
      }
    })()
    return () => {
      live = false
    }
  }, [id, round])
  return { state, reload: useCallback(() => setRound((n) => n + 1), []) }
}
