import { createElement, useEffect, useRef, useSyncExternalStore, type ReactNode } from "react"

// The Settings bar: the header and, narrow, the section tabs under it. It sticks to the top of the page's own scroller.

// Where the section list turns from a side list into a strip (settingsV2.css uses the same line).
export const STRIP_QUERY = "(max-width: 760px)"

// Gap kept between the open tab and the strip's edge.
const EDGE_PX = 12

// The strip's scrollLeft that brings a tab fully into view, moving as little as it can (like inline: "nearest").
// Sideways only: the page never moves up or down for this.
export function nearestScroll(tab: { start: number; size: number }, strip: { scroll: number; size: number; full: number }): number {
  const room = Math.max(0, strip.full - strip.size)
  let next = strip.scroll
  if (tab.start - EDGE_PX < next) next = tab.start - EDGE_PX
  else if (tab.start + tab.size + EDGE_PX > next + strip.size) next = tab.start + tab.size + EDGE_PX - strip.size
  return Math.min(room, Math.max(0, next))
}

function subscribe(changed: () => void): () => void {
  const list = window.matchMedia(STRIP_QUERY)
  list.addEventListener("change", changed)
  return () => list.removeEventListener("change", changed)
}

// True while the section list is a strip under the header.
export function useStrip(): boolean {
  return useSyncExternalStore(subscribe, () => window.matchMedia(STRIP_QUERY).matches, () => false)
}

// One sticky block: the header, and narrow the section tabs under it. Its height goes to the page as
// --settings-top-h, so a focused field or a revealed row scrolls to just below it (scroll-padding-top).
export function SettingsBar({ header, tabs }: { header: ReactNode; tabs: ReactNode | null }) {
  const bar = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const element = bar.current
    const page = element?.parentElement
    if (!element || !page) return
    const measure = (): void => page.style.setProperty("--settings-top-h", `${element.offsetHeight}px`)
    measure()
    if (typeof ResizeObserver === "undefined") return
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => observer.disconnect()
  }, [])
  return createElement("div", { ref: bar, className: "settings-bar" }, header, tabs)
}
