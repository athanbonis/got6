import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode, type TouchEvent } from "react"
import { Dialog } from "./Dialog.js"
import { fileNameOf, sizeText } from "./htmlPreview.js"
import { loadLocalImage } from "./localImageUrls.js"
import { useArtifactPreview } from "./useArtifactPreview.js"
import { useOnHost } from "./onHost.js"
import { swipeAllowed } from "./imageZoom.js"
import { ZoomImage } from "./ZoomImage.js"
import { classifySwipe, counterText, galleryItems, galleryKeyAction, indexOfPath, inVideoControls, stepIndex, type GalleryItem } from "./previewGallery.js"
import "./previewGallery.css"

function Arrow({ dir, disabled, onClick }: { dir: "prev" | "next"; disabled: boolean; onClick: () => void }) {
  return (
    <button type="button" className={`gallery-arrow ${dir}`} aria-label={dir === "next" ? "Next" : "Previous"} disabled={disabled} onClick={onClick}>
      <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
        <path d={dir === "next" ? "M9 5l7 7-7 7" : "M15 5l-7 7 7 7"} />
      </svg>
    </button>
  )
}

// The frame: the media in the middle, and only a counter, a close button and (on a PC) side arrows over it.
// A single item has no counter and no arrows.
export function GalleryStage({ index, count, onPrev, onNext, onClose, children }: { index: number; count: number; onPrev: () => void; onNext: () => void; onClose: () => void; children: ReactNode }) {
  return (
    <div className="gallery">
      <div className="gallery-media">{children}</div>
      {count > 1 && (
        <span className="gallery-counter" aria-live="polite">
          {counterText(index, count)}
        </span>
      )}
      <button type="button" className="gallery-close" aria-label="Close" title="Close (Esc)" autoFocus onClick={onClose}>
        <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
          <path d="M6 6l12 12M18 6 6 18" />
        </svg>
      </button>
      {count > 1 && <Arrow dir="prev" disabled={index === 0} onClick={onPrev} />}
      {count > 1 && <Arrow dir="next" disabled={index === count - 1} onClick={onNext} />}
    </div>
  )
}

function ImageSlide({ path, onScale }: { path: string; onScale: (scale: number) => void }) {
  const [source, setSource] = useState<string | null | undefined>(undefined)
  useEffect(() => {
    let live = true
    setSource(undefined)
    void loadLocalImage(path).then((loaded) => {
      if (live) setSource(loaded)
    })
    return () => {
      live = false
    }
  }, [path])
  if (source === undefined) return <p className="gallery-note">Opening…</p>
  if (source === null) return <p className="gallery-note">Can't open this picture</p>
  return <ZoomImage src={source} alt={fileNameOf(path)} onScale={onScale} />
}

// Unmounting on a move stops the video.
function VideoSlide({ path }: { path: string }) {
  const state = useArtifactPreview(path)
  if (state.kind !== "video") return <p className="gallery-note">{state.kind === "checking" ? "Opening…" : state.kind === "not_found" ? "Not found" : "Can't open this video"}</p>
  return <video src={state.url} controls playsInline preload="metadata" aria-label={`${fileNameOf(path)} · ${sizeText(state.bytes)}`} />
}

export function PreviewGallery({ items, start, onClose }: { items: readonly GalleryItem[]; start: number; onClose: () => void }) {
  const [index, setIndex] = useState(() => Math.max(0, Math.min(start, items.length - 1)))
  const touch = useRef<{ x: number; y: number } | null>(null)
  const zoom = useRef(1)
  const onScale = useCallback((scale: number): void => {
    zoom.current = scale
  }, [])
  const startScale = useRef(1)
  const item = items[index]
  const move = (step: 1 | -1): void => setIndex((now) => stepIndex(now, items.length, step))
  // The next picture is ready when it is reached.
  useEffect(() => {
    for (const near of [items[index - 1], items[index + 1]]) if (near?.kind === "image") void loadLocalImage(near.path)
  }, [items, index])
  if (item === undefined) return null
  const act = (action: "next" | "prev" | "close"): void => (action === "close" ? onClose() : move(action === "next" ? 1 : -1))
  const onTouchStart = (event: TouchEvent<HTMLDivElement>): void => {
    const point = event.touches[0]
    const target = event.target
    const inControls = target instanceof HTMLVideoElement && inVideoControls(point.clientY, target.getBoundingClientRect())
    startScale.current = zoom.current
    touch.current = event.touches.length === 1 && !inControls ? { x: point.clientX, y: point.clientY } : null
  }
  const onTouchEnd = (event: TouchEvent<HTMLDivElement>): void => {
    const from = touch.current
    touch.current = null
    const point = event.changedTouches[0]
    if (from === null || point === undefined || !swipeAllowed(startScale.current, zoom.current)) return
    const action = classifySwipe(point.clientX - from.x, point.clientY - from.y)
    if (action !== null) act(action)
  }
  const label = `${item.kind === "video" ? "Video" : "Picture"}: ${fileNameOf(item.path)}`
  return (
    <Dialog label={label} size="gallery" onClose={onClose}>
      <div
        className="gallery-touch"
        onTouchStart={onTouchStart}
        onTouchEnd={onTouchEnd}
        onTouchCancel={() => (touch.current = null)}
        onKeyDown={(event) => {
          const action = galleryKeyAction(event.key)
          // A focused video keeps its arrow keys for seeking.
          if (action === null || (action !== "close" && event.target instanceof HTMLVideoElement)) return
          // Handled here, so the app-wide Esc does not also act.
          event.preventDefault()
          event.stopPropagation()
          act(action)
        }}
      >
        <GalleryStage index={index} count={items.length} onPrev={() => move(-1)} onNext={() => move(1)} onClose={onClose}>
          {item.kind === "video" ? <VideoSlide key={item.path} path={item.path} /> : <ImageSlide key={item.path} path={item.path} onScale={onScale} />}
        </GalleryStage>
      </div>
    </Dialog>
  )
}

type MessageGalleryValue = { items: readonly GalleryItem[]; open: (path: string) => void }
const MessageGalleryContext = createContext<MessageGalleryValue | null>(null)

// Around one message: its pictures and videos open as one gallery when there are two or more.
export function MessageGallery({ text, fromOwner, children }: { text: string; fromOwner: boolean; children: ReactNode }) {
  const onHost = useOnHost()
  const items = useMemo(() => galleryItems(text, fromOwner, onHost), [text, fromOwner, onHost])
  const [start, setStart] = useState<number | null>(null)
  const value = useMemo<MessageGalleryValue>(() => ({ items, open: (path) => setStart(indexOfPath(items, path)) }), [items])
  return (
    <MessageGalleryContext.Provider value={value}>
      {children}
      {start !== null && start >= 0 && items.length > 1 && <PreviewGallery items={items} start={start} onClose={() => setStart(null)} />}
    </MessageGalleryContext.Provider>
  )
}

// Opens the path in its message's gallery and says true; false when it opens alone as before (one item, or not in a gallery).
export function useGalleryOpener(): (path: string) => boolean {
  const gallery = useContext(MessageGalleryContext)
  return (path) => {
    if (gallery === null || gallery.items.length < 2 || indexOfPath(gallery.items, path) < 0) return false
    gallery.open(path)
    return true
  }
}
