import { useEffect, useRef, useState, type RefObject } from "react"
import { ShellCanvas } from "./ShellCanvas.js"
import { bigSize, type ShellState } from "./shellGeometry.js"
import type { ShellLayer } from "./shellLayers.js"
import "./shell.css"

// The big shell on the calm landing; the lead chat has its own (leadShell/LeadShellFrame.tsx).

export function useBox(ref: RefObject<HTMLElement | null>): { w: number; h: number } {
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
export function fit(box: { w: number; h: number }, max: number, share: number): { w: number; h: number } {
  return bigSize(Math.min(box.w - 24, (box.h * share) / 0.7), max)
}

interface StageProps {
  state: ShellState
  layers: readonly ShellLayer[]
  summary: string
}

// Layers opened by the owner's own press; Escape closes them.
function useOwnExploded(): [boolean, () => void] {
  const [exploded, setExploded] = useState(false)
  useEffect(() => {
    if (!exploded) return
    const close = (event: KeyboardEvent): void => {
      if (event.key === "Escape") setExploded(false)
    }
    window.addEventListener("keydown", close)
    return () => window.removeEventListener("keydown", close)
  }, [exploded])
  return [exploded, () => setExploded((on) => !on)]
}

// The calm landing's drawing, under the state line.
export function ShellLanding(props: StageProps) {
  const host = useRef<HTMLDivElement>(null)
  const box = useBox(host)
  const [exploded, toggle] = useOwnExploded()
  const size = fit(box, 520, 1)
  return (
    <div ref={host} className="shell-land">
      {box.w > 0 && <ShellCanvas size="big" width={size.w} height={size.h} state={props.state} layers={props.layers} exploded={exploded} onToggle={toggle} label={`Shell: ${props.summary}. Press to ${exploded ? "close" : "open"} the layers.`} />}
    </div>
  )
}
