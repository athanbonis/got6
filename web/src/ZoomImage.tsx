import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react"
import "./previewGallery.css"
import { clampView, clickScale, doubleTapScale, IDENTITY, isDoubleTap, isTap, isZoomed, panBy, pinchView, viewTransform, wheelScale, zoomAround, type Point, type Size, type Tap, type View } from "./imageZoom.js"

type Touching = { start: View; startMid: Point; startDistance: number } | { pan: Point; moved: number; at: number; origin: Point }

// A picture that zooms: pinch and double tap on a phone; wheel, trackpad pinch, click and drag on a PC.
// `onScale` tells the owner (a gallery) when the picture is zoomed in, so it can keep its swipes for 1x.
export function ZoomImage({ src, alt, onScale }: { src: string; alt: string; onScale?: (scale: number) => void }) {
  const frame = useRef<HTMLDivElement>(null)
  const image = useRef<HTMLImageElement>(null)
  const [view, setView] = useState<View>(IDENTITY)
  const current = useRef<View>(IDENTITY)
  const apply = useCallback(
    (next: View): void => {
      current.current = next
      setView(next)
      onScale?.(next.scale)
    },
    [onScale],
  )
  useEffect(() => () => onScale?.(1), [onScale])
  // Where the picture sits at fit, and its frame; the transform does not change either.
  const sizes = (): { fit: Size; box: Size; centre: Point; natural: Size } | null => {
    const el = frame.current
    const img = image.current
    if (el === null || img === null) return null
    const rect = el.getBoundingClientRect()
    return {
      fit: { w: img.offsetWidth, h: img.offsetHeight },
      box: { w: rect.width, h: rect.height },
      centre: { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 },
      natural: { w: img.naturalWidth, h: img.naturalHeight },
    }
  }
  // Kept the same as the screen turns or resizes.
  useLayoutEffect(() => {
    const el = frame.current
    if (el === null || typeof ResizeObserver === "undefined") return
    const watcher = new ResizeObserver(() => {
      const s = sizes()
      if (s !== null && isZoomed(current.current.scale)) apply(clampView(current.current, s.fit, s.box))
    })
    watcher.observe(el)
    return () => watcher.disconnect()
  }, [apply])

  useEffect(() => {
    const el = frame.current
    if (el === null) return
    let touching: Touching | null = null
    let lastTap: Tap | null = null
    const rel = (x: number, y: number, centre: Point): Point => ({ x: x - centre.x, y: y - centre.y })
    const two = (list: TouchList, centre: Point): { mid: Point; distance: number } => {
      const a = list[0]
      const b = list[1]
      return { mid: rel((a.clientX + b.clientX) / 2, (a.clientY + b.clientY) / 2, centre), distance: Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY) }
    }
    const begin = (list: TouchList, s: NonNullable<ReturnType<typeof sizes>>, afterPinch = false): void => {
      if (list.length >= 2) {
        const { mid, distance } = two(list, s.centre)
        touching = { start: current.current, startMid: mid, startDistance: distance }
      } else if (list.length === 1) {
        const p = rel(list[0].clientX, list[0].clientY, s.centre)
        touching = { pan: p, moved: afterPinch ? Infinity : 0, at: Date.now(), origin: p }
      } else touching = null
    }
    const onStart = (event: TouchEvent): void => {
      const s = sizes()
      if (s !== null) begin(event.touches, s)
    }
    const onMove = (event: TouchEvent): void => {
      const s = sizes()
      if (s === null || touching === null) return
      if ("startDistance" in touching && event.touches.length >= 2) {
        event.preventDefault()
        const { mid, distance } = two(event.touches, s.centre)
        apply(pinchView(touching.start, touching.startMid, touching.startDistance, mid, distance, s.fit, s.box))
      } else if ("pan" in touching && event.touches.length === 1) {
        const p = rel(event.touches[0].clientX, event.touches[0].clientY, s.centre)
        touching.moved = Math.max(touching.moved, Math.hypot(p.x - touching.origin.x, p.y - touching.origin.y))
        if (isZoomed(current.current.scale)) {
          event.preventDefault()
          apply(panBy(current.current, p.x - touching.pan.x, p.y - touching.pan.y, s.fit, s.box))
        }
        touching.pan = p
      }
    }
    const onEnd = (event: TouchEvent): void => {
      const s = sizes()
      const was = touching
      if (s === null) return
      if (was !== null && "pan" in was && event.touches.length === 0) {
        const tap: Tap = { at: Date.now(), x: was.origin.x, y: was.origin.y }
        if (isTap(was.moved, tap.at - was.at)) {
          if (isDoubleTap(lastTap, tap)) {
            lastTap = null
            apply(zoomAround(current.current, doubleTapScale(current.current.scale), was.origin, s.fit, s.box))
          } else lastTap = tap
        } else lastTap = null
      } else lastTap = null
      // A pinch that ended near fit settles at fit; a finger left down carries on as a pan.
      if (!isZoomed(current.current.scale) && current.current.scale !== 1) apply(IDENTITY)
      begin(event.touches, s, was !== null && "startDistance" in was)
    }
    const onWheel = (event: WheelEvent): void => {
      const s = sizes()
      if (s === null) return
      event.preventDefault()
      const lines = event.deltaMode === 1 ? 16 : 1
      const next = wheelScale(current.current.scale, event.deltaY * lines, event.ctrlKey)
      apply(zoomAround(current.current, next, rel(event.clientX, event.clientY, s.centre), s.fit, s.box))
    }
    // The mouse: a drag pans, a click that was not a drag toggles fit and 100%.
    let mouse: { last: Point; origin: Point; moved: number } | null = null
    const onDown = (event: PointerEvent): void => {
      if (event.pointerType !== "mouse" || event.button !== 0) return
      mouse = { last: { x: event.clientX, y: event.clientY }, origin: { x: event.clientX, y: event.clientY }, moved: 0 }
      el.setPointerCapture(event.pointerId)
    }
    const onPointerMove = (event: PointerEvent): void => {
      const s = sizes()
      if (mouse === null || s === null) return
      mouse.moved = Math.max(mouse.moved, Math.hypot(event.clientX - mouse.origin.x, event.clientY - mouse.origin.y))
      if (isZoomed(current.current.scale) && mouse.moved > 4) {
        el.classList.add("dragging")
        apply(panBy(current.current, event.clientX - mouse.last.x, event.clientY - mouse.last.y, s.fit, s.box))
      }
      mouse.last = { x: event.clientX, y: event.clientY }
    }
    const onUp = (event: PointerEvent): void => {
      const s = sizes()
      const was = mouse
      mouse = null
      el.classList.remove("dragging")
      if (was === null || s === null || was.moved > 4) return
      const next = clickScale(current.current.scale, s.natural, s.fit)
      apply(zoomAround(current.current, next, rel(event.clientX, event.clientY, s.centre), s.fit, s.box))
    }
    const onCancel = (): void => {
      mouse = null
      el.classList.remove("dragging")
    }
    el.addEventListener("touchstart", onStart, { passive: false })
    el.addEventListener("touchmove", onMove, { passive: false })
    el.addEventListener("touchend", onEnd, { passive: false })
    el.addEventListener("touchcancel", onEnd, { passive: false })
    el.addEventListener("wheel", onWheel, { passive: false })
    el.addEventListener("pointerdown", onDown)
    el.addEventListener("pointermove", onPointerMove)
    el.addEventListener("pointerup", onUp)
    el.addEventListener("pointercancel", onCancel)
    return () => {
      el.removeEventListener("touchstart", onStart)
      el.removeEventListener("touchmove", onMove)
      el.removeEventListener("touchend", onEnd)
      el.removeEventListener("touchcancel", onEnd)
      el.removeEventListener("wheel", onWheel)
      el.removeEventListener("pointerdown", onDown)
      el.removeEventListener("pointermove", onPointerMove)
      el.removeEventListener("pointerup", onUp)
      el.removeEventListener("pointercancel", onCancel)
    }
  }, [apply])

  return (
    <div ref={frame} className={`zoom-surface${isZoomed(view.scale) ? " zoomed" : ""}`}>
      <img ref={image} src={src} alt={alt} draggable={false} style={{ transform: viewTransform(view) }} />
    </div>
  )
}
