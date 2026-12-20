import { useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from "react"
import { highlightTail } from "./chatLayout.js"
import { applyLayerBox, layerBox, readFieldMetrics } from "./mirrorStyle.js"
import { liveSpans } from "./liveFormat.js"
import { pasteTokens } from "./pastedText.js"
import { isKeptPaste } from "./pasteStore.js"

const UPRIGHT = '"Got6 Upright"'
const SAMPLE = "The quick brown fox jumps over the lazy dog 0123456789 WAVE fi ffl @#&?"

// A slanted copy of the box's own font keeps every glyph's width; a real italic face would not, so it falls back to a tint.
async function slantKeepsWidths(field: HTMLTextAreaElement): Promise<boolean> {
  const style = getComputedStyle(field)
  const loaded = await document.fonts.load(`italic ${style.fontSize} ${UPRIGHT}`).catch(() => [])
  const context = document.createElement("canvas").getContext("2d")
  if (loaded.length === 0 || context === null) return false
  const width = (font: string): number => {
    context.font = font
    return context.measureText(SAMPLE).width
  }
  const own = width(`${style.fontSize} ${style.fontFamily}`)
  return Math.abs(width(`italic ${style.fontSize} ${UPRIGHT}`) - own) < 0.01
}

// Painted behind the transparent text of the box, so the box stays the one source of the text, caret and selection.
// The grey text after the caret (autocomplete): where it sits in the text, and what it says.
export interface GhostMark {
  at: number
  text: string
  // A whole name that replaces the typed word, drawn as a pill.
  replace: boolean
  // The mic's live words, not autocomplete.
  voice?: boolean
}

export function ComposeHighlight({ input, text, names, ghost }: { input: RefObject<HTMLTextAreaElement | null>; text: string; names: readonly string[]; ghost?: GhostMark | null }) {
  const layer = useRef<HTMLDivElement>(null)
  const ghostLayer = useRef<HTMLDivElement>(null)
  const spans = useMemo(() => liveSpans(text, names, pasteTokens(text, isKeptPaste)), [text, names])
  const [slant, setSlant] = useState(false)

  useEffect(() => {
    const field = input.current
    if (!field) return
    let live = true
    void slantKeepsWidths(field).then((fits) => {
      if (live) setSlant(fits)
    })
    return () => {
      live = false
    }
  }, [input])

  useLayoutEffect(() => {
    const field = input.current
    const copy = layer.current
    if (!field || !copy) return
    const sync = (): void => {
      for (const target of [copy, ghostLayer.current]) {
        if (target === null) continue
        // The layer takes the box's padding, spacing and inside size (scrollbar left out), so lines wrap and sit where the box's own do.
        applyLayerBox(target, layerBox(readFieldMetrics(field)))
        target.scrollTop = field.scrollTop
        target.scrollLeft = field.scrollLeft
      }
    }
    sync()
    // The box's height is set after this runs, so sync again once it has settled.
    const frame = requestAnimationFrame(sync)
    field.addEventListener("scroll", sync)
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(sync)
    observer?.observe(field)
    return () => {
      cancelAnimationFrame(frame)
      field.removeEventListener("scroll", sync)
      observer?.disconnect()
    }
  }, [input, spans, ghost])

  return (
    <>
      <div ref={layer} className="composer-highlight" data-slant={slant ? "face" : "tint"} aria-hidden="true">
        {spans.map((span, index) => (
          <span key={index} className={span.styles.length === 0 ? undefined : span.styles.map((style) => `lf-${style}`).join(" ")}>
            {span.text}
          </span>
        ))}
        {highlightTail(text)}
      </div>
      {ghost != null && (
        <div ref={ghostLayer} className="composer-highlight composer-ghost-layer" aria-hidden="true">
          <span className="ac-pad">{text.slice(0, ghost.at)}</span>
          <span className={ghost.voice === true ? "voice-live" : ghost.replace ? "ac-pill" : "ac-ghost"}>{ghost.text}</span>
        </div>
      )}
    </>
  )
}
