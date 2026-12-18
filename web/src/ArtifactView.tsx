import { artifactTitle } from "../../src/shared/artifactSchema.js"
import { ArtifactDraw } from "./ArtifactDrawing.js"
import { Dialog } from "./Dialog.js"
import { answerDecision } from "./leadDeskApi.js"
import { chipLine } from "./artifactDraw.js"
import { useArtifact } from "./useArtifact.js"
import { useEffect, useState } from "react"
import "./htmlPreview.css"
import "./artifact.css"

// The artifact by id, drawn; a decision's buttons answer its card through the Lead desk's own answer route.
export function ArtifactBody({ id }: { id: string }) {
  const { state, reload } = useArtifact(id)
  if (state.kind === "loading") return <p className="ak-note">Opening…</p>
  if (state.kind === "missing") return <p className="ak-note">This artifact is gone.</p>
  if (state.kind === "failed") return <p className="ak-note">Could not open this artifact. Try again.</p>
  const { view } = state
  const pick = async (index: number, label: string): Promise<boolean> => {
    if (view.card === null) return false
    const result = await answerDecision(view.card.id, index, label)
    reload()
    return result.ok
  }
  return <ArtifactDraw artifact={view.artifact} card={view.card} onPick={pick} />
}

// The whole page at #/artifact/<id>: no app around it, so it can be opened or screenshotted on its own.
export function ArtifactPage({ id }: { id: string }) {
  return (
    <main className="ak-page">
      <ArtifactBody id={id} />
    </main>
  )
}

// In the chat: a chip that opens the drawn artifact in a sheet.
export function ArtifactCardChip({ id }: { id: string }) {
  const { state } = useArtifact(id)
  const [open, setOpen] = useState(false)
  useEffect(() => {
    if (!open) return
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === "Escape") setOpen(false)
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [open])
  if (state.kind === "missing") return <div className="preview-chip off"><span className="preview-chip-icon" /><span className="preview-chip-text"><b>Artifact</b><small>Gone</small></span></div>
  const ready = state.kind === "ready" ? state.view.artifact : null
  const title = ready === null ? "Artifact" : artifactTitle(ready)
  return (
    <>
      <button type="button" className="preview-chip" disabled={ready === null} onClick={() => setOpen(true)}>
        <span className="preview-chip-icon">
          <svg className="preview-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
            <path d="M4 5h16v14H4zM4 10h16M9 10v9" />
          </svg>
        </span>
        <span className="preview-chip-text">
          <b>{title}</b>
          <small>{ready === null ? (state.kind === "loading" ? "Opening…" : "Can't open") : chipLine(ready)}</small>
        </span>
      </button>
      {open && ready !== null && (
        <Dialog label={title} size="wide" onClose={() => setOpen(false)}>
          <div className="ak-sheet">
            <div className="ak-sheet-bar">
              <button type="button" className="preview-close" aria-label="Close" title="Close (Esc)" onClick={() => setOpen(false)} autoFocus>
                <svg className="preview-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
                  <path d="M6 6l12 12M18 6 6 18" />
                </svg>
              </button>
            </div>
            <ArtifactBody id={id} />
          </div>
        </Dialog>
      )}
    </>
  )
}
