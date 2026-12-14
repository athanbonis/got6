import { useEffect, useState } from "react"
import { openLocalPath, vsCodeFound } from "./api.js"
import { copyText } from "./clipboard.js"
import { Dialog } from "./Dialog.js"
import { FormattedText } from "./FormattedText.js"
import { fileNameOf, shortPreviewPath } from "./htmlPreview.js"
import { mdContentMessage } from "./mdPreview.js"
import { HOST_ONLY_TIP, useOnHost } from "./onHost.js"
import { useMdContent } from "./useMdPreview.js"
import "./htmlPreview.css"

// The file as Markdown, read-only. It is drawn by the chat's own renderer: no raw HTML, links by the usual rules.
export function MdPreviewBody({ text }: { text: string }) {
  return (
    <div className="md-body">
      <FormattedText text={text} />
    </div>
  )
}

export function MdPreviewModal({ path, onClose }: { path: string; onClose: () => void }) {
  const content = useMdContent(path)
  const [codeFound, setCodeFound] = useState(false)
  const onHost = useOnHost()
  const [note, setNote] = useState("")
  const name = fileNameOf(path)

  useEffect(() => {
    let live = true
    void vsCodeFound().then((found) => {
      if (live) setCodeFound(found)
    })
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== "Escape" || event.defaultPrevented) return
      event.preventDefault()
      onClose()
    }
    document.addEventListener("keydown", onKeyDown)
    return () => {
      live = false
      document.removeEventListener("keydown", onKeyDown)
    }
  }, [onClose])

  const edit = async (): Promise<void> => {
    const result = await openLocalPath(path, codeFound ? "code" : "files")
    setNote(result.ok ? "" : "Couldn't open")
  }
  const copy = async (): Promise<void> => {
    if (content?.kind !== "text") return
    setNote((await copyText(content.text)) ? "Copied" : "Couldn't copy")
  }

  return (
    <Dialog label={`Markdown: ${name}`} size="preview" onClose={onClose}>
      <div className="preview-head">
        <div className="preview-title">
          <b>{name}</b>
          <small title={path}>{shortPreviewPath(path)}</small>
        </div>
        <div className="preview-actions">
          {note !== "" && (
            <span className="preview-sandbox" role="status">
              {note}
            </span>
          )}
          <button type="button" className="preview-btn" disabled={!onHost} title={onHost ? undefined : HOST_ONLY_TIP} onClick={() => void edit()}>
            {codeFound ? "Open in editor" : "Show in folder"}
          </button>
          <button type="button" className="preview-btn" disabled={content?.kind !== "text"} onClick={() => void copy()}>
            Copy
          </button>
          <button type="button" className="preview-close" aria-label="Close" title="Close (Esc)" onClick={onClose} autoFocus>
            <svg className="preview-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
              <path d="M6 6l12 12M18 6 6 18" />
            </svg>
          </button>
        </div>
      </div>
      <div className="md-scroll">
        {content === null && <p className="muted">Loading…</p>}
        {content !== null && content.kind !== "text" && <p className="muted">{mdContentMessage(content)}</p>}
        {content?.kind === "text" && <MdPreviewBody text={content.text} />}
      </div>
      <div className="preview-hint" aria-hidden="true">
        <kbd>Esc</kbd> to close
      </div>
    </Dialog>
  )
}
