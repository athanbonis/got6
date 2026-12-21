import { useState } from "react"
import { fileNameOf, sizeText } from "./htmlPreview.js"
import { MdPreviewModal } from "./MdPreviewModal.js"
import { useMdPreview } from "./useMdPreview.js"
import { UPDATED_LINE, UpdatedTag } from "./UpdatedTag.js"
import "./htmlPreview.css"

function ChipIcon({ off }: { off: boolean }) {
  return (
    <span className="preview-chip-icon">
      <svg className="preview-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
        {off ? <circle cx="12" cy="12" r="8" strokeDasharray="4 3" /> : <path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8zM14 3v5h5M9 13h6M9 16h4" />}
      </svg>
    </span>
  )
}

// One local Markdown file under a message: checks it, then opens it read-only. Nothing when it may not be previewed.
// updated: the reply's turn changed this file, which an earlier message showed.
export function MdPreviewChip({ path, updated = false }: { path: string; updated?: boolean }) {
  const state = useMdPreview(path)
  const [open, setOpen] = useState(false)
  const name = fileNameOf(path)
  if (state.kind === "hidden") return null
  if (state.kind !== "ready") {
    const line = state.kind === "checking" ? "Checking…" : state.kind === "not_found" ? "Not found" : `Too large to preview${state.bytes === null ? "" : ` · ${sizeText(state.bytes)}`}`
    return (
      <div className="preview-chip off">
        <ChipIcon off />
        <span className="preview-chip-text">
          <b>{name}</b>
          <small>{line}</small>
        </span>
      </div>
    )
  }
  return (
    <>
      <button type="button" className={updated ? "preview-chip updated" : "preview-chip"} title={`Read ${name}`} onClick={() => setOpen(true)}>
        <ChipIcon off={false} />
        <span className="preview-chip-text">
          <b>
            {name}
            {updated && <UpdatedTag />}
          </b>
          <small>
            Markdown · {sizeText(state.bytes)}
            {updated && UPDATED_LINE}
          </small>
        </span>
      </button>
      {open && <MdPreviewModal path={path} onClose={() => setOpen(false)} />}
    </>
  )
}
