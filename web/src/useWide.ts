import { useSyncExternalStore } from "react"
import { WIDE_QUERY } from "./railState.js"

function subscribe(changed: () => void): () => void {
  const list = window.matchMedia(WIDE_QUERY)
  list.addEventListener("change", changed)
  return () => list.removeEventListener("change", changed)
}

// Desktop windows (900 px and wider). Phones and narrow windows keep the drawer and the top-bar Ask / Auto.
export function useWide(): boolean {
  return useSyncExternalStore(subscribe, () => window.matchMedia(WIDE_QUERY).matches, () => false)
}
