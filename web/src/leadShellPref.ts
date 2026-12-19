import { useSyncExternalStore } from "react"

// "New lead shell": off unless this browser turned it on, saved per browser like Haptics.

const KEY = "got6:leadShell"
const CHANGED = "got6:lead-shell"

type Store = Pick<Storage, "getItem" | "setItem">

function defaultStore(): Store | null {
  try {
    return window.localStorage
  } catch {
    return null
  }
}

export function readLeadShell(store: Store | null = defaultStore()): boolean {
  try {
    return store?.getItem(KEY) === "1"
  } catch {
    return false
  }
}

export function writeLeadShell(on: boolean, store: Store | null = defaultStore()): void {
  try {
    store?.setItem(KEY, on ? "1" : "0")
  } catch {
    // Storage blocked: the choice lasts until reload.
  }
  if (typeof window !== "undefined") window.dispatchEvent(new Event(CHANGED))
}

function subscribe(onChange: () => void): () => void {
  window.addEventListener(CHANGED, onChange)
  window.addEventListener("storage", onChange)
  return () => {
    window.removeEventListener(CHANGED, onChange)
    window.removeEventListener("storage", onChange)
  }
}

export function useLeadShell(): boolean {
  return useSyncExternalStore(subscribe, () => readLeadShell(), () => false)
}
