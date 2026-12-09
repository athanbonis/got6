import { useEffect, useState } from "react"
import { fetchNotebook } from "./agentApi.js"
import { Dialog } from "./Dialog.js"

type Shown = { kind: "loading" } | { kind: "error" } | { kind: "shown"; text: string | null }

// The agent's notebook, read-only: what its next fresh session starts from.
export function NotebookDialog({ paneId, agentName, onClose }: { paneId: string; agentName: string; onClose: () => void }) {
  const [shown, setShown] = useState<Shown>({ kind: "loading" })
  useEffect(() => {
    let live = true
    void fetchNotebook(paneId).then((result) => {
      if (live) setShown(result.ok ? { kind: "shown", text: result.text } : { kind: "error" })
    })
    return () => {
      live = false
    }
  }, [paneId])
  const title = `Notebook (${agentName})`
  return (
    <Dialog label={title} size="wide" onClose={onClose}>
      <header className="dialog-head">
        <h2>{title}</h2>
        <button type="button" className="btn" onClick={onClose} autoFocus>
          Close
        </button>
      </header>
      {shown.kind === "loading" && <p className="muted">Loading…</p>}
      {shown.kind === "error" && <p className="inline-error">Could not read the notebook.</p>}
      {shown.kind === "shown" && (shown.text === null ? <p className="muted">No notebook yet. It is written when the agent hands over to a fresh session.</p> : <pre className="notebook-text">{shown.text}</pre>)}
    </Dialog>
  )
}
