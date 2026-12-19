import { useEffect, useRef, type KeyboardEvent, type MouseEvent } from "react"
import { addShell, type LoopShell } from "./shellLoop.js"
import { approach, backingScale, BIG_SHAPE, blendWeights, FINISHED_S, layerAtY, showsLabels, weightsOf, type ShellState, type Weights } from "./shellGeometry.js"
import { fpsOf } from "./shellScheduler.js"
import { drawShell, readShellColors, type ShellColors } from "./shellDraw.js"
import { onLightPage, shapeAt, tailShape } from "./shellSizing.js"
import { defaultLayers, type ShellLayer } from "./shellLayers.js"
import { useReducedMotion } from "../useReducedMotion.js"

// One shell on a canvas. The page's single loop (shellLoop.ts) draws it; it is skipped offscreen and with the tab hidden.

export interface ShellCanvasProps {
  size: "tiny" | "big"
  // CSS pixels.
  width: number
  height: number
  state: ShellState
  layers?: readonly ShellLayer[]
  exploded?: boolean
  // The shell may move; false holds it still (while the owner types).
  moving?: boolean
  // Draw the layer names when opened; defaults to on for the big shell.
  labels?: boolean
  className?: string
  // The lead chat's tail shell: a fixed 44px look in a roomier box (shellSizing.ts tailShape). Other shells leave this off.
  tail?: boolean
  label?: string
  // Makes the canvas a button that explodes it.
  onToggle?: () => void
  // The spaces view, layers open: a press reports the named layer under it (its id), or null off the layers; arrow keys step through the named layers.
  selected?: string | null
  onPick?: (id: string | null) => void
  // How fast the shell moves, 1 by default; it eases to a new value. The lead chat speeds it up a little while the lead works.
  speed?: number
  // The gap between open layers, in design units.
  gap?: number
}

// The index of the picked layer; null when none (or it is gone).
function pickedIndex(p: ShellCanvasProps): number | null {
  const at = p.selected === undefined || p.selected === null ? -1 : (p.layers ?? []).findIndex((layer) => layer.id === p.selected)
  return at < 0 ? null : at
}

interface Live {
  props: ShellCanvasProps
  reduce: boolean
}

export function ShellCanvas(props: ShellCanvasProps) {
  const reduce = useReducedMotion()
  const canvas = useRef<HTMLCanvasElement>(null)
  const live = useRef<Live>({ props, reduce })
  live.current = { props, reduce }
  const sync = useRef<(() => void) | null>(null)
  // Sizing and anything else the drawing reads is picked up on the next frame.
  useEffect(() => sync.current?.())
  useEffect(() => {
    const el = canvas.current
    if (!el) return
    const ctx = el.getContext("2d")
    if (!ctx) return
    let colors: ShellColors = readShellColors(el)
    let weights: Weights = weightsOf(live.current.props.state)
    let state = live.current.props.state
    let stateAge = 0
    let clock = 1.3
    let pace = live.current.props.speed ?? 1
    let explode = live.current.props.exploded ? 1 : 0
    let sized = ""
    const item: LoopShell & { stop: boolean } = {
      stop: false,
      visible: true,
      fps: fpsOf(live.current.props.size),
      waited: 0,
      dirty: true,
      get animated() {
        const { props: p, reduce: r } = live.current
        if (r || p.moving === false) return false
        return p.size === "big" || p.state !== "idle" || state !== "idle" || stateAge < FINISHED_S
      },
      tick(dt) {
        const { props: p, reduce: r } = live.current
        item.fps = fpsOf(p.size)
        if (p.state !== state) {
          state = p.state
          stateAge = 0
          item.dirty = true
        }
        stateAge += dt
        const blended = blendWeights(weights, p.state, dt, r)
        weights = blended.weights
        if (blended.moving) item.dirty = true
        const goal = p.exploded ? 1 : 0
        const next = r ? goal : approach(explode, goal, dt, 0.95)
        if (next !== explode) {
          explode = next
          item.dirty = true
        }
        const paceGoal = p.speed ?? 1
        pace = r ? 1 : pace + (paceGoal - pace) * (1 - Math.exp(-dt * 2))
        if (item.animated) clock += dt * pace
        if (r && state === "finished" && stateAge < FINISHED_S + 1) item.dirty = true
        // The pixel ratio is in the key: a zoom or a move to another screen resizes the backing store.
        const key = `${p.width}x${p.height}@${backingScale(window.devicePixelRatio)}`
        if (key !== sized) item.dirty = true
      },
      draw() {
        const { props: p, reduce: r } = live.current
        const scale = backingScale(window.devicePixelRatio)
        const key = `${p.width}x${p.height}@${scale}`
        if (key !== sized) {
          sized = key
          el.width = Math.round(p.width * scale)
          el.height = Math.round(p.height * scale)
        }
        drawShell({ ctx, scale, w: p.width, h: p.height, shape: p.tail ? tailShape(window.devicePixelRatio, onLightPage(colors.text)) : shapeAt(Math.max(p.width, p.height), window.devicePixelRatio), layers: p.layers ?? defaultLayers(p.state), weights, t: clock, age: stateAge, reduce: r, exploded: explode, labels: showsLabels(p.size, p.labels), colors, finished: state === "finished", selected: pickedIndex(p), ...(p.gap === undefined ? {} : { gap: p.gap }) })
      },
    }
    sync.current = () => {
      item.dirty = true
    }
    const remove = addShell(item)
    const seen = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        item.visible = entry.isIntersecting
        if (item.visible) item.dirty = true
      }
    })
    seen.observe(el)
    // A theme change (the page's data-theme or the system's) re-reads the colours.
    const retheme = (): void => {
      colors = readShellColors(el)
      item.dirty = true
    }
    const watch = new MutationObserver(retheme)
    watch.observe(document.documentElement, { attributes: true })
    const dark = window.matchMedia("(prefers-color-scheme: dark)")
    dark.addEventListener("change", retheme)
    return () => {
      remove()
      seen.disconnect()
      watch.disconnect()
      dark.removeEventListener("change", retheme)
    }
  }, [])
  const named = (props.layers ?? []).filter((layer) => layer.label !== null)
  const pickAt = (event: MouseEvent<HTMLCanvasElement>): void => {
    const box = event.currentTarget.getBoundingClientRect()
    const index = layerAtY(event.clientY - box.top, props.width, props.height, (props.layers ?? []).length, BIG_SHAPE, event.clientX - box.left)
    const layer = index === null ? undefined : (props.layers ?? [])[index]
    props.onPick?.(layer && layer.label !== null ? layer.id : null)
  }
  const step = (event: KeyboardEvent): void => {
    if (!props.onPick || named.length === 0 || (event.key !== "ArrowDown" && event.key !== "ArrowUp")) return
    event.preventDefault()
    const at = named.findIndex((layer) => layer.id === props.selected)
    const next = event.key === "ArrowDown" ? (at + 1) % named.length : at <= 0 ? named.length - 1 : at - 1
    props.onPick(named[next].id)
  }
  const press = (event: KeyboardEvent): void => {
    if (props.onToggle && (event.key === "Enter" || event.key === " ")) {
      event.preventDefault()
      props.onToggle()
    }
  }
  const picking = props.onPick !== undefined
  const interactive = props.onToggle !== undefined || picking
  return (
    <canvas
      ref={canvas}
      className={`shell-canvas ${props.size}${interactive ? " press" : ""}${props.className ? ` ${props.className}` : ""}`}
      style={{ width: props.width, height: props.height }}
      aria-hidden={interactive ? undefined : true}
      role={picking ? "group" : interactive ? "button" : undefined}
      tabIndex={interactive ? 0 : undefined}
      aria-pressed={interactive && !picking ? props.exploded === true : undefined}
      aria-label={interactive ? props.label : undefined}
      onClick={picking ? pickAt : props.onToggle}
      onKeyDown={picking ? step : interactive ? press : undefined}
    />
  )
}
