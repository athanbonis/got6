import { useEffect, useLayoutEffect, useRef, type RefObject } from "react"
import type { FocusKind, KeyInput } from "./shortcuts.js"

const TEXT_INPUT_TYPES = new Set(["text", "search", "email", "url", "tel", "password", "number"])

export function focusKind(target: EventTarget | null): FocusKind {
  if (target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement) return "text"
  if (target instanceof HTMLInputElement) return TEXT_INPUT_TYPES.has(target.type) ? "text" : "control"
  if (target instanceof HTMLElement && target.isContentEditable) return "text"
  if (target instanceof HTMLButtonElement || target instanceof HTMLAnchorElement) return "control"
  return "other"
}

export function keyInput(event: KeyboardEvent): KeyInput {
  const { key, ctrlKey, metaKey, altKey, shiftKey, code } = event
  return { key, ctrlKey, metaKey, altKey, shiftKey, code, altGraph: event.getModifierState("AltGraph") }
}

// One window listener for the app's lifetime; it always calls the latest handler.
export function useKeydown(handle: (event: KeyboardEvent) => boolean): void {
  const latest = useRef(handle)
  useLayoutEffect(() => {
    latest.current = handle
  })
  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (event.defaultPrevented || event.isComposing) return
      if (latest.current(event)) event.preventDefault()
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [])
}

export function selectedProps(selected: boolean): { "aria-current"?: boolean; tabIndex?: number } {
  return selected ? { "aria-current": true, tabIndex: -1 } : {}
}

// Focus follows the keyboard selection, so Enter and screen readers land on it.
export function useSelectedItem<T extends HTMLElement>(selected: boolean): RefObject<T | null> {
  const ref = useRef<T>(null)
  useEffect(() => {
    const element = ref.current
    if (!selected || !element) return
    element.focus({ preventScroll: true })
    element.scrollIntoView({ block: "nearest" })
  }, [selected])
  return ref
}
