import { useEffect, type RefObject } from "react"
import { isHandheld } from "./phoneScreen.js"
import { nearestScroll } from "./settingsBar.js"

const SLACK_PX = 2

export interface ScrollBox {
  start: number
  size: number
  full: number
}

// Which sides of a scrolling strip or box still hide something.
export function scrollEdges({ start, size, full }: ScrollBox): { before: boolean; after: boolean } {
  return { before: start > SLACK_PX, after: full - size - start > SLACK_PX }
}

// Where a strip scrolls to, so the open tab sits in its middle.
export function centredScroll(tab: { start: number; size: number }, strip: { size: number }): number {
  return Math.max(0, tab.start - (strip.size - tab.size) / 2)
}

// Marks a sideways strip with the sides that hide more; phoneLayout.css fades those. Looks again when `key` changes;
// with `selector`, a phone keeps the open tab in view: in the middle, or with fit "nearest" moved just enough, on any
// width where the strip scrolls.
export function useStripEdges(strip: RefObject<HTMLElement | null>, { key, selector, fit = "centre" }: { key: string; selector?: string; fit?: "centre" | "nearest" }): void {
  useEffect(() => {
    const element = strip.current
    if (!element) return
    const tab = selector === undefined ? null : element.querySelector<HTMLElement>(selector)
    const mark = (): void => {
      const { before, after } = scrollEdges({ start: element.scrollLeft, size: element.clientWidth, full: element.scrollWidth })
      element.toggleAttribute("data-more-before", before)
      element.toggleAttribute("data-more-after", after)
    }
    const place = (): void => {
      if (tab && (fit === "nearest" || isHandheld()) && element.scrollWidth > element.clientWidth) {
        const start = tab.getBoundingClientRect().left - element.getBoundingClientRect().left + element.scrollLeft
        element.scrollLeft =
          fit === "nearest"
            ? nearestScroll({ start, size: tab.offsetWidth }, { scroll: element.scrollLeft, size: element.clientWidth, full: element.scrollWidth })
            : centredScroll({ start, size: tab.offsetWidth }, { size: element.clientWidth })
      }
      mark()
    }
    place()
    element.addEventListener("scroll", mark, { passive: true })
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(place)
    observer?.observe(element)
    return () => {
      element.removeEventListener("scroll", mark)
      observer?.disconnect()
    }
  }, [strip, selector, key, fit])
}
