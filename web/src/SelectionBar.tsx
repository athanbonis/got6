import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react"
import type { FormatStyle, Selection } from "./composeFormat.js"
import { FormatBar, SELECTION_STYLES } from "./FormatBar.js"
import { applyLayerBox, layerBox, readFieldMetrics } from "./mirrorStyle.js"
import { selectionBarPlace, selectionBarShown, type TextPoint } from "./selectionBarPlace.js"

const GAP = 6

// Where two places in the box's text sit, measured on a hidden copy laid out like the box.
function textPoints(field: HTMLTextAreaElement, start: number, end: number): [TextPoint, TextPoint] | null {
  const parent = field.parentElement
  if (parent === null) return null
  const copy = document.createElement("div")
  applyLayerBox(copy, layerBox(readFieldMetrics(field)))
  Object.assign(copy.style, { position: "absolute", visibility: "hidden", whiteSpace: "pre-wrap", overflowWrap: "anywhere", overflow: "hidden" })
  const marks = [document.createElement("span"), document.createElement("span")] as const
  copy.append(field.value.slice(0, start), marks[0], field.value.slice(start, end), marks[1], field.value.slice(end) || " ")
  parent.append(copy)
  const at = (mark: HTMLSpanElement): TextPoint => ({ left: copy.offsetLeft + mark.offsetLeft, top: copy.offsetTop + mark.offsetTop - field.scrollTop })
  const points: [TextPoint, TextPoint] = [at(marks[0]), at(marks[1])]
  copy.remove()
  return points
}

// Desktop: no bar at rest; a small one floats over selected text. Shortcuts work either way.
export function SelectionBar({ input, selection, active, disabled, onFormat }: { input: RefObject<HTMLTextAreaElement | null>; selection: Selection; active: ReadonlySet<FormatStyle>; disabled: boolean; onFormat: (style: FormatStyle) => void }) {
  const holder = useRef<HTMLDivElement>(null)
  const [focused, setFocused] = useState(false)
  const [dragging, setDragging] = useState(false)

  // Focus in the box or the bar keeps it; a mouse drag hides it until the button comes up.
  useEffect(() => {
    const field = input.current
    const area = field?.parentElement
    if (!field || !area) return
    const read = (): void => setFocused(area.contains(document.activeElement))
    const press = (event: MouseEvent): void => {
      if (event.button === 0) setDragging(true)
    }
    const release = (): void => setDragging(false)
    const leave = (event: FocusEvent): void => setFocused(event.relatedTarget instanceof Node && area.contains(event.relatedTarget))
    read()
    area.addEventListener("focusin", read)
    area.addEventListener("focusout", leave)
    field.addEventListener("mousedown", press)
    document.addEventListener("mouseup", release)
    return () => {
      area.removeEventListener("focusin", read)
      area.removeEventListener("focusout", leave)
      field.removeEventListener("mousedown", press)
      document.removeEventListener("mouseup", release)
    }
  }, [input])

  const shown = selectionBarShown({ disabled, start: selection.start, end: selection.end, focused, dragging })

  useLayoutEffect(() => {
    const field = input.current
    const bar = holder.current
    if (!shown || !field || !bar) return
    const points = textPoints(field, selection.start, selection.end)
    if (points === null) return
    const place = selectionBarPlace({ start: points[0], end: points[1], barWidth: bar.offsetWidth, barHeight: bar.offsetHeight, fieldWidth: field.parentElement?.clientWidth ?? 0, gap: GAP })
    bar.style.left = `${place.left}px`
    bar.style.top = `${place.top}px`
  }, [shown, input, selection.start, selection.end])

  if (!shown) return null
  return (
    <div
      ref={holder}
      className="selection-bar"
      onKeyDown={(event) => {
        if (event.key !== "Escape") return
        event.preventDefault()
        input.current?.focus()
      }}
    >
      <FormatBar active={active} disabled={false} onFormat={onFormat} only={SELECTION_STYLES} />
    </div>
  )
}
