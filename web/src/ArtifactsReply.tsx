import { useEffect, useState } from "react"
import { apiFetch } from "./apiFetch.js"
import { artifactsHeading, designPagesFrom, type ArtifactsState } from "./artifactsList.js"
import { HtmlPreviewChip } from "./HtmlPreviewChip.js"

async function fetchDesignPages(spaceId: string): Promise<ArtifactsState> {
  try {
    const response = await apiFetch(`/api/spaces/${encodeURIComponent(spaceId)}/design-pages`, { cache: "no-store" })
    if (!response.ok) return { kind: "failed" }
    const pages = designPagesFrom(await response.json())
    return pages === null ? { kind: "failed" } : { kind: "ready", pages }
  } catch {
    return { kind: "failed" }
  }
}

// Got6's answer to /artifacts in the Lead box: the space's design pages as chips. Never sent to the agent.
export function ArtifactsReply({ spaceId, onDismiss }: { spaceId: string; onDismiss: () => void }) {
  const [state, setState] = useState<ArtifactsState>({ kind: "loading" })
  useEffect(() => {
    let live = true
    void fetchDesignPages(spaceId).then((answer) => {
      if (live) setState(answer)
    })
    return () => {
      live = false
    }
  }, [spaceId])
  return (
    <div className="artifacts-reply" role="status">
      <p className="small">
        <span className="command-tag small" style={{ marginLeft: 0 }}>Got6</span> {artifactsHeading(state)}{" "}
        <button type="button" className="small" onClick={onDismiss}>
          Dismiss
        </button>
      </p>
      {state.kind === "ready" && state.pages.length > 0 && (
        <div className="artifacts-chips">
          {state.pages.map((page) => (
            <HtmlPreviewChip key={page.path} link={{ path: page.path, query: "", hash: "" }} label={page.name} />
          ))}
        </div>
      )}
      {state.kind === "ready" && state.pages.length > 0 && <p className="muted small">Click a chip to open it. Nothing is sent to an agent.</p>}
    </div>
  )
}
