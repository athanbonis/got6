import { useEffect, useRef, useSyncExternalStore } from "react"
import { phoneHistory } from "./phoneHistory.js"

// A phone upright, or on its side. Tablets and mouse windows keep their wider layout.
export const LIST_QUERY = "(max-width: 559px), (pointer: coarse) and (max-height: 559px)"

function subscribe(changed: () => void): () => void {
  const query = window.matchMedia(LIST_QUERY)
  query.addEventListener("change", changed)
  return () => query.removeEventListener("change", changed)
}

// True on a phone, either way up: the Shell's spaces view uses the phone layout.
export function useGraphList(): boolean {
  return useSyncExternalStore(subscribe, () => window.matchMedia(LIST_QUERY).matches)
}

// While open on a phone, the browser's Back closes the view instead of leaving the page under it.
export function useBackCloses(open: boolean, onClose: (() => void) | undefined): void {
  const phone = useGraphList()
  const close = useRef(onClose)
  close.current = onClose
  useEffect(() => (open && phone ? phoneHistory().openSheet(() => close.current?.()) : undefined), [open, phone])
}
