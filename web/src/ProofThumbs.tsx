import { useEffect, useState } from "react"
import { ImageViewer, type OpenImage } from "./MessageImages.js"
import { loadLocalImage } from "./localImageUrls.js"

// The before and after shots of a proof card as two tiny thumbnails; a tap opens one large. Each shows only once
// the server has allowed it (the same check as pictures in a reply), so a refused or missing file leaves nothing.
function useShot(path: string): string | null {
  const [source, setSource] = useState<string | null>(null)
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
  return source
}

export function ProofThumbs({ before, after }: { before: string; after: string }) {
  const first = useShot(before)
  const second = useShot(after)
  const [open, setOpen] = useState<OpenImage | null>(null)
  // A pair or nothing: one picture alone would not be a before and after.
  if (first === null || second === null) return null
  return (
    <span className="deck-thumbs">
      <button type="button" className="deck-thumb" title="Before (tap to open)" aria-label="Before" onClick={() => setOpen({ source: first, label: "Before" })}>
        <img src={first} alt="" />
      </button>
      <button type="button" className="deck-thumb" title="After (tap to open)" aria-label="After" onClick={() => setOpen({ source: second, label: "After" })}>
        <img src={second} alt="" />
      </button>
      <ImageViewer open={open} onClose={() => setOpen(null)} />
    </span>
  )
}
