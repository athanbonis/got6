import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react"
import { placeMarks, type MarkPlace, type Room } from "./markPlaces.js"
import type { Spot } from "./shellProgress.js"

export interface MarkWords {
  id: string
  name: string
  short: string
  fold: boolean
  drift: number
}

// Reads a label's real sizes in the hidden probe (.sp-probe), which has the marks' own fonts.
function measurer(probe: HTMLElement): (mark: MarkWords) => { word: number; height: (width: number, lines: number) => number } {
  const words = probe.querySelector<HTMLElement>(".sp-o-text")!
  const name = words.querySelector<HTMLElement>("b")!
  const short = words.querySelector<HTMLElement>("span")!
  return (mark) => {
    const set = (width: string): void => {
      probe.classList.toggle("fold", mark.fold)
      if (name.textContent !== mark.name) name.textContent = mark.name
      if (short.textContent !== mark.short) short.textContent = mark.short
      words.style.width = width
    }
    set("max-content")
    const line = name.getBoundingClientRect().height
    // The status has no reason to wrap; the name may, between words.
    short.style.whiteSpace = "nowrap"
    set("min-content")
    const word = Math.ceil(words.getBoundingClientRect().width)
    short.style.whiteSpace = ""
    const seen = new Map<number, { name: number; short: number }>()
    return {
      word,
      height: (width, lines) => {
        let at = seen.get(width)
        if (at === undefined) {
          set(`${width}px`)
          at = { name: name.getBoundingClientRect().height, short: short.getBoundingClientRect().height }
          seen.set(width, at)
        }
        return Math.min(at.name, lines * line) + at.short
      },
    }
  }
}

// Each mark's place by its words' real size, before the paint; again when a name, the room or the font changes.
export function useMarkPlaces(marks: readonly MarkWords[], spot: Spot, room: Room): { probe: RefObject<HTMLDivElement | null>; places: ReadonlyMap<string, MarkPlace> } {
  const probe = useRef<HTMLDivElement>(null)
  const [places, setPlaces] = useState<ReadonlyMap<string, MarkPlace>>(() => new Map())
  const [sized, setSized] = useState("")
  const input = JSON.stringify([marks, spot, room])
  useLayoutEffect(() => {
    if (probe.current === null) return
    const measure = measurer(probe.current)
    setPlaces(placeMarks(marks.map((mark) => ({ id: mark.id, drift: mark.drift, ...measure(mark) })), spot, room))
    // input holds the marks, the spot and the room by value.
  }, [input, sized])
  // A web font that loads late, or a new text size, changes the size of the words themselves.
  useEffect(() => {
    const all = probe.current?.querySelector(".sp-probe-all")
    if (!all) return
    const watch = new ResizeObserver(() => {
      const box = all.getBoundingClientRect()
      setSized(`${box.width}x${box.height}`)
    })
    watch.observe(all)
    return () => watch.disconnect()
  }, [])
  return { probe, places }
}
