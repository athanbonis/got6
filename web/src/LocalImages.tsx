import { useEffect, useState } from "react"
import { ImageThumb, ImageViewer, type OpenImage } from "./MessageImages.js"
import { isOutside, loadLocalImage } from "./localImageUrls.js"
import { NOT_ALLOWED_LINE } from "./htmlPreview.js"
import "./htmlPreview.css"
import { useGalleryOpener } from "./MessageGallery.js"
import { localImageLabel } from "./localImagePaths.js"

function LocalImage({ path, more, onOpen }: { path: string; more: number; onOpen: (source: string, label: string) => void }) {
  const [source, setSource] = useState<string | null>(null)
  const [refused, setRefused] = useState(false)
  const gallery = useGalleryOpener()
  useEffect(() => {
    let live = true
    setSource(null)
    setRefused(false)
    void loadLocalImage(path).then((loaded) => {
      if (!live) return
      setSource(loaded)
      setRefused(loaded === null && isOutside(path))
    })
    return () => {
      live = false
    }
  }, [path])
  // Outside the allowed folders: an off chip says why there is no picture, rather than nothing.
  if (refused) {
    return (
      <div className="preview-chip off" title={path}>
        <span className="preview-chip-icon">
          <svg className="preview-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
            <path d="M5 4h14a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1z" />
            <path d="m4 16 5-5 4 4 2-2 5 5" />
          </svg>
        </span>
        <span className="preview-chip-text">
          <b>{localImageLabel(path)}</b>
          <small>{NOT_ALLOWED_LINE}</small>
        </span>
      </div>
    )
  }
  // Nothing while loading or when it can't be read: the path stays in the text as it is.
  return source === null ? null : <ImageThumb source={source} label={localImageLabel(path)} more={more} onOpen={(shown, label) => (gallery(path) ? undefined : onOpen(shown, label))} />
}

// Thumbnails of the local pictures a reply names; each shows once the server has allowed it, or an off chip when it refused.
export function LocalImages({ paths, hidden = 0 }: { paths: readonly string[]; hidden?: number }) {
  const [open, setOpen] = useState<OpenImage | null>(null)
  if (paths.length === 0) return null
  return (
    <>
      {/* Empty (and hidden by CSS) until a picture is ready, so no gap shows. */}
      <div className="msg-images">
        {paths.map((path, at) => (
          <LocalImage key={path} path={path} more={at === paths.length - 1 ? hidden : 0} onOpen={(source, label) => setOpen({ source, label })} />
        ))}
      </div>
      <ImageViewer open={open} onClose={() => setOpen(null)} />
    </>
  )
}
