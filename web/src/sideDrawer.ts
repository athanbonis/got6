import { useEffect, useRef } from "react"

const SWIPE_MIN_PX = 50

export interface Point {
  x: number
  y: number
}

// A finger moved left, clearly more sideways than up or down.
export function swipedShut(from: Point, to: Point): boolean {
  const left = from.x - to.x
  return left >= SWIPE_MIN_PX && left > Math.abs(to.y - from.y) * 1.5
}

// Both side drawers (Spaces, Projects) close with a swipe to the left, anywhere on the screen.
export function useSwipeShut(open: boolean, close: () => void): void {
  const latest = useRef(close)
  latest.current = close
  useEffect(() => {
    if (!open) return
    let from: Point | null = null
    const start = (event: TouchEvent): void => {
      const touch = event.touches.length === 1 ? event.touches[0] : undefined
      from = touch ? { x: touch.clientX, y: touch.clientY } : null
    }
    const end = (event: TouchEvent): void => {
      const touch = event.changedTouches[0]
      if (from && touch && swipedShut(from, { x: touch.clientX, y: touch.clientY })) latest.current()
      from = null
    }
    document.addEventListener("touchstart", start, { passive: true })
    document.addEventListener("touchend", end, { passive: true })
    return () => {
      document.removeEventListener("touchstart", start)
      document.removeEventListener("touchend", end)
    }
  }, [open])
}
