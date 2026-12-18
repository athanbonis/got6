import { useEffect, useState } from "react"
import { ImageThumb, ImageViewer, type OpenImage } from "./MessageImages.js"
import { loadLocalImage } from "./localImageUrls.js"
import { useGalleryOpener } from "./MessageGallery.js"
import { localImageLabel } from "./localImagePaths.js"

function LocalImage({ path, more, onOpen }: { path: string; more: number; onOpen: (source: string, label: string) => void }) {
  const [source, setSource] = useState<string | null>(null)
  const gallery = useGalleryOpener()
  useEffect(() => {
    let live = true
    setSource(null)
    void loadLocalImage(path).then((loaded) => {
      if (live) setSource(loaded)
    })
    return () => {
      live = false
    }
  }, [path])
  // Nothing while loading or when refused: the path stays in the text as it is.
  return source === null ? null : <ImageThumb source={source} label={localImageLabel(path)} more={more} onOpen={(shown, label) => (gallery(path) ? undefined : onOpen(shown, label))} />
}

// Thumbnails of the local pictures a reply names; each shows only once the server has allowed it.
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
