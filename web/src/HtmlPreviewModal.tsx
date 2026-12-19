import { useEffect, useRef, useState } from "react"
import { Dialog } from "./Dialog.js"
import { isLargePage, isPreviewEsc, largePageText, shortPreviewPath } from "./htmlPreview.js"
import { isStandalone } from "./homeScreen.js"
import "./htmlPreview.css"

interface HtmlPreviewModalProps {
  title: string
  // The file path as written in the message, with its query.
  path: string
  // The capability URL with the link's query and hash.
  url: string
  // The page's size; a large page waits for a tap before it loads.
  bytes?: number
  onClose: () => void
}

// The page runs sandboxed on its own loopback origin: scripts only, no access to Got6, no network.
export function HtmlPreviewModal({ title, path, url, bytes = 0, onClose }: HtmlPreviewModalProps) {
  const frame = useRef<HTMLIFrameElement>(null)
  const [loadLarge, setLoadLarge] = useState(false)
  const waiting = isLargePage(bytes) && !loadLarge

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== "Escape" || event.defaultPrevented) return
      event.preventDefault()
      onClose()
    }
    const onMessage = (event: MessageEvent): void => {
      if (isPreviewEsc(event, frame.current?.contentWindow)) onClose()
    }
    document.addEventListener("keydown", onKeyDown)
    window.addEventListener("message", onMessage)
    return () => {
      document.removeEventListener("keydown", onKeyDown)
      window.removeEventListener("message", onMessage)
    }
  }, [onClose])

  return (
    <Dialog label={`Preview: ${title}`} size="preview" onClose={onClose}>
      <div className="preview-head">
        <div className="preview-title" title={path}>
          <b>{title}</b>
          <small title={path}>{shortPreviewPath(path)}</small>
        </div>
        <div className="preview-actions">
          <span className="preview-sandbox" title="Runs in a sandbox: no access to Got6, no network">
            <svg className="preview-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
              <rect x="5" y="11" width="14" height="9" rx="2" />
              <path d="M8 11V8a4 4 0 0 1 8 0v3" />
            </svg>
            Sandboxed
          </span>
          {/* From the Home Screen it could open in place of the app, with no way back. */}
          {!isStandalone() && <button type="button" className="preview-btn" onClick={() => window.open(url, "_blank", "noopener,noreferrer")}>
            <svg className="preview-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
              <path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5" />
            </svg>
            Open in browser
          </button>}
          <button type="button" className="preview-close" aria-label="Close" title="Close (Esc)" onClick={onClose} autoFocus>
            <svg className="preview-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
              <path d="M6 6l12 12M18 6 6 18" />
            </svg>
          </button>
        </div>
      </div>
      <div className="preview-frame">
        {waiting ? (
          <div className="preview-large">
            <p>{largePageText(bytes)}</p>
            <button type="button" className="preview-btn" onClick={() => setLoadLarge(true)}>
              Open anyway
            </button>
          </div>
        ) : (
          <iframe ref={frame} src={url} title={`Preview of ${title}`} sandbox="allow-scripts" referrerPolicy="no-referrer" />
        )}
      </div>
      <div className="preview-hint" aria-hidden="true">
        <kbd>Esc</kbd> to close
      </div>
    </Dialog>
  )
}
