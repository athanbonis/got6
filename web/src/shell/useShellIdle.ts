import { useCallback, useEffect, useRef, useState } from "react"
import { TYPING_PAUSE_MS } from "../liveCalm.js"
import { idleLeft, inputEffect, movedEnough, type InputFacts } from "./shellIdle.js"

const KINDS: Record<string, InputFacts["kind"]> = { keydown: "key", pointermove: "move", pointerdown: "press", wheel: "wheel", touchstart: "touch", focusin: "focus" }

// After the idle time with no input at the PC the shell comes to the middle; any input sends it back. Nothing here touches the box, so typed text stays.
export function useShellIdle(active: boolean) {
  const [centred, setCentred] = useState(false)
  const [exploded, setExploded] = useState(false)
  // False for a moment after a key press: the drawing stands still while the owner types.
  const [moving, setMoving] = useState(true)
  const state = useRef({ centred, exploded })
  state.current = { centred, exploded }
  useEffect(() => {
    if (!active) {
      setCentred(false)
      setExploded(false)
      return
    }
    let last = Date.now()
    let timer = 0
    let typing = 0
    let pointer: { x: number; y: number } | null = null
    const arm = (): void => {
      window.clearTimeout(timer)
      timer = window.setTimeout(() => {
        const left = idleLeft(last, Date.now())
        if (left > 0) return arm()
        if (!document.hidden) setCentred(true)
        else arm()
      }, idleLeft(last, Date.now()) + 50)
    }
    const input = (event: Event): void => {
      const kind = KINDS[event.type]
      if (kind === undefined) return
      if (kind === "move") {
        const e = event as PointerEvent
        const at = { x: e.clientX, y: e.clientY }
        if (!movedEnough(pointer, at)) return
        pointer = at
      }
      const target = event.target instanceof Element ? event.target : null
      const effect = inputEffect({ kind, key: (event as KeyboardEvent).key, centred: state.current.centred, exploded: state.current.exploded, onShell: target?.closest(".shell-canvas.big.press") != null })
      if (effect.restart) last = Date.now()
      if (effect.back) {
        setCentred(false)
        setExploded(false)
      }
      if (effect.close) setExploded(false)
      if (kind === "key" && !effect.close) {
        setMoving(false)
        window.clearTimeout(typing)
        typing = window.setTimeout(() => setMoving(true), TYPING_PAUSE_MS + 50)
      }
      arm()
    }
    const names = Object.keys(KINDS)
    for (const name of names) window.addEventListener(name, input, { passive: true, capture: true })
    arm()
    return () => {
      for (const name of names) window.removeEventListener(name, input, { capture: true })
      window.clearTimeout(timer)
      window.clearTimeout(typing)
    }
  }, [active])
  const toggle = useCallback(() => setExploded((on) => !on), [])
  return { centred: active && centred, exploded: active && centred && exploded, moving, toggle }
}
