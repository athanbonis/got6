import { useState, type ReactNode } from "react"
import { fileNameOf, NOT_ALLOWED_LINE, pageName, pageUrl, sizeText } from "./htmlPreview.js"
import type { HtmlLink } from "./localPaths.js"
import { HtmlPreviewModal } from "./HtmlPreviewModal.js"
import { useHtmlPreview } from "./useHtmlPreview.js"
import { useVisualCheck } from "./useVisualCheck.js"
import { visualChipOf } from "./visualChip.js"
import { UPDATED_LINE, UpdatedTag } from "./UpdatedTag.js"
import "./htmlPreview.css"

const PAGE_ICON = (
  <>
    <path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z" />
    <path d="M14 3v5h5" />
  </>
)

function ChipIcon({ state }: { state: "page" | "checking" | "gone" | "large" }) {
  return (
    <span className="preview-chip-icon">
      <svg className="preview-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
        {state === "checking" ? <circle cx="12" cy="12" r="8" strokeDasharray="4 3" /> : PAGE_ICON}
        {state === "page" && <path d="m10 13-2 2 2 2M14 13l2 2-2 2" />}
        {state === "gone" && <path d="m9.5 12.5 5 5M14.5 12.5l-5 5" />}
        {state === "large" && <path d="M12 11v4M12 18h.01" />}
      </svg>
    </span>
  )
}

// One local page link under a message: checks it, then opens the sandboxed preview. Nothing when it may not be previewed.
// label: a name the owner gave the page (a pinned link); it wins over the file name and page title.
// fallback: shown instead of nothing when the page may not be previewed (a page line in the text).
// updated: the reply's turn changed this page, which an earlier message showed.
export function HtmlPreviewChip({ link, label, fallback = null, updated = false }: { link: Pick<HtmlLink, "path" | "query" | "hash">; label?: string; fallback?: ReactNode; updated?: boolean }) {
  const state = useHtmlPreview(link.path)
  const visual = visualChipOf(useVisualCheck(link.path))
  const [open, setOpen] = useState(false)
  const name = label?.trim() || pageName(link.path)
  // A label wins over the page's title, which wins over the tidy name. Held and checked chips show the same.
  const title = label?.trim() ? name : ((state.kind === "ready" ? state.title : null) ?? name)

  if (state.kind === "hidden") return <>{fallback}</>
  // A page the visual check holds back says why; the owner may still open it (the preview stays sandboxed).
  if (visual.kind === "held") {
    const url = state.kind === "ready" ? pageUrl(state.url, link.query, link.hash) : null
    return (
      <>
        <div className="preview-chip off held" title={visual.detail}>
          <ChipIcon state="gone" />
          <span className="preview-chip-text">
            <b>{title}</b>
            <small>{visual.line}</small>
          </span>
          {url !== null && (
            <button type="button" className="preview-chip-anyway" onClick={() => setOpen(true)}>
              Open anyway
            </button>
          )}
        </div>
        {open && url !== null && state.kind === "ready" && <HtmlPreviewModal title={title} path={`${link.path}${link.query}`} url={url} bytes={state.bytes} onClose={() => setOpen(false)} />}
      </>
    )
  }
  if (state.kind !== "ready") {
    // A page line keeps its path text above the chip, so the path can still be copied.
    const keep = state.kind === "not_allowed" ? fallback : null
    const line = state.kind === "checking" ? "Checking…" : state.kind === "not_found" ? "Not found" : state.kind === "not_allowed" ? NOT_ALLOWED_LINE : state.kind === "on_pc" ? "Previews open on the PC" : `Too large to preview${state.bytes === null ? "" : ` · ${sizeText(state.bytes)}`}`
    return (
      <>
        {keep}
        <div className="preview-chip off" title={link.path}>
          <ChipIcon state={state.kind === "checking" ? "checking" : state.kind === "not_found" || state.kind === "not_allowed" ? "gone" : "large"} />
          <span className="preview-chip-text">
            {/* Refused: the file name, since a tidy name like ".cache" for .cache/index.html says little. */}
            <b>{state.kind === "not_allowed" && !label?.trim() ? fileNameOf(link.path) : name}</b>
            <small>{line}</small>
          </span>
        </div>
      </>
    )
  }

  const url = pageUrl(state.url, link.query, link.hash)
  return (
    <>
      <button type="button" className={updated ? "preview-chip updated" : "preview-chip"} title={link.path} onClick={() => setOpen(true)}>
        <ChipIcon state="page" />
        <span className="preview-chip-text">
          <b>
            {title}
            {updated && <UpdatedTag />}
          </b>
          <small>
            {link.query !== "" && <span className="preview-chip-query">{link.query} · </span>}
            {/* The check state when there is one ("Checked · 0.6 min read"), else the size. */}
            {visual.kind === "badge" ? <span className="preview-chip-badge">{visual.line}</span> : sizeText(state.bytes)}
            {updated && UPDATED_LINE}
          </small>
        </span>
      </button>
      {open && <HtmlPreviewModal title={title} path={`${link.path}${link.query}`} url={url} bytes={state.bytes} onClose={() => setOpen(false)} />}
    </>
  )
}
