import { useEffect, useRef, type MouseEvent, type PointerEvent } from "react"
import { LONG_PRESS_MS, OWN_PRESS_SELECTOR, pressMoved, startsLongPress, SWALLOW_CLICK_MS } from "./longPress.js"

function onOwnTarget(target: EventTarget | null): boolean {
  return target instanceof Element && target.closest(OWN_PRESS_SELECTOR) !== null
}

// Holding a finger still on the element calls onPress once. Off (desktop) it hands out nothing.
export function useLongPress(enabled: boolean, onPress: () => void) {
  const timer = useRef<number | null>(null)
  const from = useRef<{ x: number; y: number } | null>(null)
  const press = useRef(onPress)
  press.current = onPress
  const cancel = (): void => {
    if (timer.current !== null) window.clearTimeout(timer.current)
    timer.current = null
    from.current = null
  }
  useEffect(() => cancel, [])
  if (!enabled) return {}
  const fire = (): void => {
    cancel()
    const swallow = (event: Event): void => {
      event.preventDefault()
      event.stopPropagation()
    }
    window.addEventListener("click", swallow, { capture: true, once: true })
    window.setTimeout(() => window.removeEventListener("click", swallow, { capture: true }), SWALLOW_CLICK_MS)
    press.current()
  }
  return {
    onPointerDown: (event: PointerEvent<HTMLElement>): void => {
      cancel()
      if (!startsLongPress(event.pointerType, event.button, onOwnTarget(event.target))) return
      from.current = { x: event.clientX, y: event.clientY }
      timer.current = window.setTimeout(fire, LONG_PRESS_MS)
    },
    onPointerMove: (event: PointerEvent<HTMLElement>): void => {
      if (from.current !== null && pressMoved(from.current, event.clientX, event.clientY)) cancel()
    },
    onPointerUp: cancel,
    onPointerCancel: cancel,
    // The phone's own long-press menu (Android) would come on top; links and chips keep theirs.
    onContextMenu: (event: MouseEvent<HTMLElement>): void => {
      if (!onOwnTarget(event.target)) event.preventDefault()
    },
  }
}
