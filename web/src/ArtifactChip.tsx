import { useState } from "react"
import { itemsText } from "./artifactKinds.js"
import { ArtifactModal } from "./ArtifactModal.js"
import { fileNameOf, NOT_ALLOWED_LINE, sizeText } from "./htmlPreview.js"
import { useGalleryOpener } from "./MessageGallery.js"
import { useArtifactPreview } from "./useArtifactPreview.js"
import "./htmlPreview.css"

// A video or a folder a reply names, on a phone: checked first, then opened in its own viewer. Nothing when it may not be opened.
export function ArtifactChip({ path }: { path: string }) {
  const state = useArtifactPreview(path)
  const [open, setOpen] = useState(false)
  const gallery = useGalleryOpener()
  if (state.kind === "hidden") return null
  const name = fileNameOf(path.replace(/[\\/]+$/, ""))
  if (state.kind !== "video" && state.kind !== "folder") {
    return (
      <div className="preview-chip off">
        <span className="preview-chip-icon" />
        <span className="preview-chip-text">
          <b>{name}</b>
          <small>{state.kind === "checking" ? "Checking…" : state.kind === "not_allowed" ? NOT_ALLOWED_LINE : "Not found"}</small>
        </span>
      </div>
    )
  }
  return (
    <>
      <button type="button" className="preview-chip" title={path} onClick={() => (state.kind === "video" && gallery(path) ? undefined : setOpen(true))}>
        <span className="preview-chip-icon">
          <svg className="preview-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
            {state.kind === "video" ? <path d="M5 4h14a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1zM10 9l5 3-5 3z" /> : <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />}
          </svg>
        </span>
        <span className="preview-chip-text">
          <b>{name}</b>
          <small>{state.kind === "video" ? `Video · ${sizeText(state.bytes)}` : `Folder · ${itemsText(state.entries.length)}${state.more ? "+" : ""}`}</small>
        </span>
      </button>
      {open && <ArtifactModal path={path} kind={state.kind} onClose={() => setOpen(false)} />}
    </>
  )
}
