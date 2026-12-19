import { useEffect, useState } from "react"
import { Dialog } from "./Dialog.js"
import { artifactKindOf, type ArtifactKind, type FolderEntry } from "./artifactKinds.js"
import { fileNameOf, pageName, pageUrl, shortPreviewPath, sizeText } from "./htmlPreview.js"
import { HtmlPreviewModal } from "./HtmlPreviewModal.js"
import { ImageViewer } from "./MessageImages.js"
import { MdPreviewModal } from "./MdPreviewModal.js"
import { loadLocalImage } from "./localImageUrls.js"
import { useArtifactPreview } from "./useArtifactPreview.js"
import { useHtmlPreview } from "./useHtmlPreview.js"
import "./htmlPreview.css"

function useEscape(onClose: () => void) {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose()
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [onClose])
}

function Notice({ label, text, onClose }: { label: string; text: string; onClose: () => void }) {
  useEscape(onClose)
  return (
    <Dialog label={label} size="wide" onClose={onClose}>
      <div className="artifact-note">
        <p>{text}</p>
        <button type="button" className="btn" autoFocus onClick={onClose}>
          Close
        </button>
      </div>
    </Dialog>
  )
}

function PageModal({ path, onClose }: { path: string; onClose: () => void }) {
  const state = useHtmlPreview(path)
  if (state.kind === "ready") return <HtmlPreviewModal title={state.title ?? pageName(path)} path={path} url={pageUrl(state.url, "", "")} bytes={state.bytes} onClose={onClose} />
  if (state.kind === "checking") return <Notice label="Opening" text="Opening…" onClose={onClose} />
  return <Notice label="Can't open" text={state.kind === "not_found" ? "Not found" : "Can't open this page"} onClose={onClose} />
}

function ImageModal({ path, onClose }: { path: string; onClose: () => void }) {
  const [source, setSource] = useState<string | null | undefined>(undefined)
  useEffect(() => {
    let live = true
    void loadLocalImage(path).then((loaded) => {
      if (live) setSource(loaded)
    })
    return () => {
      live = false
    }
  }, [path])
  if (source === undefined) return <Notice label="Opening" text="Opening…" onClose={onClose} />
  if (source === null) return <Notice label="Can't open" text="Can't open this picture" onClose={onClose} />
  return <ImageViewer open={{ source, label: fileNameOf(path) }} onClose={onClose} />
}

// The video plays from the app's own listener, in ranges, so a phone can seek.
function VideoModal({ path, onClose }: { path: string; onClose: () => void }) {
  const state = useArtifactPreview(path)
  const name = fileNameOf(path)
  useEscape(state.kind === "video" ? onClose : () => {})
  if (state.kind !== "video") return <Notice label={`Video: ${name}`} text={state.kind === "checking" ? "Opening…" : state.kind === "not_found" ? "Not found" : "Can't open this video"} onClose={onClose} />
  return (
    <Dialog label={`Video: ${name}`} size="wide" onClose={onClose}>
      <div className="artifact-video">
        <video src={state.url} controls playsInline preload="metadata" aria-label={name} />
        <div className="artifact-video-foot">
          <span title={path}>
            {name} · {sizeText(state.bytes)}
          </span>
          <button type="button" className="btn" autoFocus onClick={onClose}>
            Close
          </button>
        </div>
      </div>
    </Dialog>
  )
}

function entryText(entry: FolderEntry): string {
  return entry.kind === "folder" ? "Folder" : sizeText(entry.bytes)
}

function FolderModal({ path, onClose }: { path: string; onClose: () => void }) {
  const state = useArtifactPreview(path)
  const [child, setChild] = useState<FolderEntry | null>(null)
  useEscape(state.kind === "folder" && child === null ? onClose : () => {})
  if (child !== null) return <ArtifactModal path={child.kind === "folder" ? `${child.path}/` : child.path} kind={child.kind} onClose={() => setChild(null)} />
  if (state.kind !== "folder") return <Notice label="Folder" text={state.kind === "checking" ? "Opening…" : state.kind === "not_found" ? "Not found" : "Can't open this folder"} onClose={onClose} />
  return (
    <Dialog label={`Folder: ${fileNameOf(path.replace(/[\\/]+$/, ""))}`} size="wide" onClose={onClose}>
      <div className="artifact-folder">
        <div className="preview-head">
          <div className="preview-title">
            <b>{fileNameOf(path.replace(/[\\/]+$/, ""))}</b>
            <small title={path}>{shortPreviewPath(path)}</small>
          </div>
          <div className="preview-actions">
            <button type="button" className="preview-close" aria-label="Close" title="Close (Esc)" onClick={onClose} autoFocus>
              <svg className="preview-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
                <path d="M6 6l12 12M18 6 6 18" />
              </svg>
            </button>
          </div>
        </div>
        <ul className="artifact-list">
          {state.entries.length === 0 && <li className="muted">Nothing here a phone can open</li>}
          {state.entries.map((entry) => (
            <li key={entry.path}>
              <button type="button" className="artifact-row" onClick={() => setChild(entry)}>
                <b>{entry.name}</b>
                <small>{entryText(entry)}</small>
              </button>
            </li>
          ))}
          {state.more && <li className="muted">More than this are here</li>}
        </ul>
      </div>
    </Dialog>
  )
}

// What a phone opens from a path in a reply: the same viewers the chips use, by what the path names.
export function ArtifactModal({ path, kind = artifactKindOf(path), onClose }: { path: string; kind?: ArtifactKind | null; onClose: () => void }) {
  if (kind === "page") return <PageModal path={path} onClose={onClose} />
  if (kind === "md") return <MdPreviewModal path={path} onClose={onClose} />
  if (kind === "image") return <ImageModal path={path} onClose={onClose} />
  if (kind === "video") return <VideoModal path={path} onClose={onClose} />
  if (kind === "folder") return <FolderModal path={path} onClose={onClose} />
  return null
}
