import { useEffect, useRef, type MouseEvent, type PointerEvent } from "react"
import { LONG_PRESS_MS, OWN_PRESS_SELECTOR, PRESSING_ATTRIBUTE, pressMoved, startsLongPress, SWALLOW_CLICK_MS } from "./longPress.js"

function onOwnTarget(target: EventTarget | null): boolean {
  return target instanceof Element && target.closest(OWN_PRESS_SELECTOR) !== null
}

function noSelection(event: Event): void {
  event.preventDefault()
}

// Holding a finger still on the element calls onPress once. Off (desktop) it hands out nothing.
// While the finger is down the phone may not start its own text selection or callout (see PRESSING_ATTRIBUTE);
// they come back when it lifts, so text stays selectable (the sheet's "Select text" starts one).
export function useLongPress(enabled: boolean, onPress: () => void) {
  const timer = useRef<number | null>(null)
  const from = useRef<{ x: number; y: number } | null>(null)
  const held = useRef<HTMLElement | null>(null)
  const press = useRef(onPress)
  press.current = onPress
  const stopTimer = (): void => {
    if (timer.current !== null) window.clearTimeout(timer.current)
    timer.current = null
    from.current = null
  }
  const release = (): void => {
    stopTimer()
    held.current?.removeAttribute(PRESSING_ATTRIBUTE)
    held.current = null
    document.removeEventListener("selectstart", noSelection, true)
  }
  useEffect(() => release, [])
  if (!enabled) return {}
  const fire = (): void => {
    // The finger is still down: the selection stays blocked until it lifts.
    stopTimer()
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
      release()
      if (!startsLongPress(event.pointerType, event.button, onOwnTarget(event.target))) return
      from.current = { x: event.clientX, y: event.clientY }
      held.current = event.currentTarget
      held.current.setAttribute(PRESSING_ATTRIBUTE, "")
      document.addEventListener("selectstart", noSelection, true)
      timer.current = window.setTimeout(fire, LONG_PRESS_MS)
    },
    onPointerMove: (event: PointerEvent<HTMLElement>): void => {
      if (from.current !== null && pressMoved(from.current, event.clientX, event.clientY)) release()
    },
    onPointerUp: release,
    onPointerCancel: release,
    // The phone's own long-press menu (Android) would come on top; links and chips keep theirs.
    onContextMenu: (event: MouseEvent<HTMLElement>): void => {
      if (!onOwnTarget(event.target)) event.preventDefault()
    },
  }
}
