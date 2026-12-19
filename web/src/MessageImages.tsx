import { useEffect, useState } from "react"
import { imageKindOf, isFileId, type FileKind } from "../../src/shared/imageId.js"
import { fileChipText, knownFile } from "./attachments.js"
import type { AttachedFile } from "../../src/shared/attachedFiles.js"
import { Dialog } from "./Dialog.js"
import { loadImage, openAttachment, type ImageSource } from "./imageUrls.js"
import { ZoomImage } from "./ZoomImage.js"

function useImage(id: string): ImageSource | "loading" {
  const [source, setSource] = useState<ImageSource | "loading">("loading")
  useEffect(() => {
    let live = true
    void loadImage(id).then((loaded) => {
      if (live) setSource(loaded)
    })
    return () => {
      live = false
    }
  }, [id])
  return source
}

function Thumbnail({ id, index, file, onOpen }: { id: string; index: number; file?: { name: string; size: number }; onOpen: (source: string, label: string) => void }) {
  if (isFileId(id)) return <FileChip id={id} file={file} />
  return <ImageThumbnail id={id} index={index} onOpen={onOpen} />
}

// A sent file: its kind (the name is not kept); a PDF or text file opens in a new tab, an HTML page only in the preview.
function FileChip({ id, file }: { id: string; file?: { name: string; size: number } }) {
  const label = fileChipText(imageKindOf(id) as FileKind, file)
  if (id.endsWith(".html")) return <span className="msg-image placeholder muted small" title={file?.name}>{label}</span>
  return (
    <button type="button" className="msg-image placeholder muted small" title={file === undefined ? "Open in a new tab" : `${file.name}: open in a new tab`} onClick={() => void openAttachment(id)}>
      {label}
    </button>
  )
}

// A picture as a button that opens it large.
export function ImageThumb({ source, label, more = 0, onOpen }: { source: string; label: string; more?: number; onOpen: (source: string, label: string) => void }) {
  return (
    <button type="button" className="msg-image" title="View full size" onClick={() => onOpen(source, label)}>
      <img src={source} alt={label} />
      {more > 0 && <span className="msg-image-more" aria-label={`${more} more`}>+{more}</span>}
    </button>
  )
}

function ImageThumbnail({ id, index, onOpen }: { id: string; index: number; onOpen: (source: string, label: string) => void }) {
  const source = useImage(id)
  const label = `Image ${index + 1}`
  if (source === "expired") return <span className="msg-image placeholder muted small">Image expired</span>
  if (source === null) return <span className="msg-image placeholder muted small">Image not loaded</span>
  if (source === "loading") return <span className="msg-image placeholder" aria-label={`${label}, loading`} />
  return <ImageThumb source={source} label={label} onOpen={onOpen} />
}

export type OpenImage = { source: string; label: string }

// The large view; Esc closes it before the app-wide Esc acts.
export function ImageViewer({ open, onClose }: { open: OpenImage | null; onClose: () => void }) {
  if (open === null) return null
  return (
    <Dialog label={open.label} size="wide" onClose={onClose}>
      <div
        className="image-view"
        onKeyDown={(event) => {
          if (event.key !== "Escape") return
          // Handled here, so the app-wide Esc does not also act.
          event.preventDefault()
          event.stopPropagation()
          onClose()
        }}
      >
        <ZoomImage src={open.source} alt={open.label} />
        <button type="button" className="btn" autoFocus onClick={onClose}>
          Close
        </button>
      </div>
    </Dialog>
  )
}

export function MessageImages({ ids, files = [] }: { ids: readonly string[]; files?: readonly AttachedFile[] }) {
  const [open, setOpen] = useState<OpenImage | null>(null)
  return (
    <>
      <div className="msg-images">
        {ids.map((id, index) => (
          <Thumbnail key={id} id={id} index={index} file={files.find((item) => item.id === id) ?? knownFile(id)} onOpen={(source, label) => setOpen({ source, label })} />
        ))}
      </div>
      <ImageViewer open={open} onClose={() => setOpen(null)} />
    </>
  )
}
