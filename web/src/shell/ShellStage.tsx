import { useEffect, useRef, useState, type RefObject } from "react"
import { ShellCanvas } from "./ShellCanvas.js"
import { bigSize, type ShellState } from "./shellGeometry.js"
import type { ShellLayer } from "./shellLayers.js"
import "./shell.css"

// The big shell on Lead: faint behind the chat (glass shows it through), in the middle when the owner is idle, and on the calm landing.

function useBox(ref: RefObject<HTMLElement | null>): { w: number; h: number } {
  const [box, setBox] = useState({ w: 0, h: 0 })
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const read = (): void => setBox({ w: Math.round(el.clientWidth), h: Math.round(el.clientHeight) })
    read()
    const watch = new ResizeObserver(read)
    watch.observe(el)
    return () => watch.disconnect()
  }, [ref])
  return box
}

// The largest 10:7 shell that fits the box.
function fit(box: { w: number; h: number }, max: number, share: number): { w: number; h: number } {
  return bigSize(Math.min(box.w - 24, (box.h * share) / 0.7), max)
}

interface StageProps {
  state: ShellState
  layers: readonly ShellLayer[]
  summary: string
}

export function ShellBackdrop(props: StageProps & { centred: boolean; exploded: boolean; moving: boolean; onToggle: () => void }) {
  const host = useRef<HTMLDivElement>(null)
  const box = useBox(host)
  const size = fit(box, 760, props.centred ? 0.86 : 0.9)
  return (
    <div ref={host} className={`shell-bg${props.centred ? " centred" : ""}`} data-calm={props.centred ? "centred" : "faint"}>
      {box.w > 0 && (
        <div className="shell-bg-art">
          <ShellCanvas size="big" width={size.w} height={size.h} state={props.state} layers={props.layers} exploded={props.exploded} moving={props.moving} onToggle={props.centred ? props.onToggle : undefined} label={`Shell: ${props.summary}. Press to ${props.exploded ? "close" : "open"} the layers.`} />
        </div>
      )}
    </div>
  )
}

// The calm landing's drawing, under the state line.
export function ShellLanding(props: StageProps) {
  const host = useRef<HTMLDivElement>(null)
  const box = useBox(host)
  const [exploded, setExploded] = useState(false)
  useEffect(() => {
    if (!exploded) return
    const close = (event: KeyboardEvent): void => {
      if (event.key === "Escape") setExploded(false)
    }
    window.addEventListener("keydown", close)
    return () => window.removeEventListener("keydown", close)
  }, [exploded])
  const size = fit(box, 520, 1)
  return (
    <div ref={host} className="shell-land">
      {box.w > 0 && <ShellCanvas size="big" width={size.w} height={size.h} state={props.state} layers={props.layers} exploded={exploded} onToggle={() => setExploded((on) => !on)} label={`Shell: ${props.summary}. Press to ${exploded ? "close" : "open"} the layers.`} />}
    </div>
  )
}
