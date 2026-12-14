import { useSyncExternalStore } from "react"

// The Live graph's two choices, kept apart from Settings so a switch can be wired there later:
//   readLiveBackground / writeLiveBackground / useLiveBackground: the faint graph behind Lead's chat (off by default).
//   readActivityMode / writeActivityMode: the Activity page's tab, Live, List, Usage or Jobs (Live by default).

export type ActivityMode = "live" | "list" | "usage" | "jobs"
const MODES: readonly ActivityMode[] = ["live", "list", "usage", "jobs"]

const BACKGROUND_KEY = "got6:liveBackground"
const BATTERY_KEY = "got6:liveOnBattery"
const MODE_KEY = "got6:activityMode"
const CHANGED = "got6:live-pref"

type Store = Pick<Storage, "getItem" | "setItem">

function defaultStore(): Store | null {
  try {
    return window.localStorage
  } catch {
    return null
  }
}

export function readLiveBackground(store: Store | null = defaultStore()): boolean {
  try {
    return store?.getItem(BACKGROUND_KEY) === "1"
  } catch {
    return false
  }
}

export function writeLiveBackground(on: boolean, store: Store | null = defaultStore()): void {
  try {
    store?.setItem(BACKGROUND_KEY, on ? "1" : "0")
  } catch {
    // Storage blocked: the choice lasts until reload.
  }
  if (typeof window !== "undefined") window.dispatchEvent(new Event(CHANGED))
}

// "Show on battery too": off by default.
export function readLiveOnBattery(store: Store | null = defaultStore()): boolean {
  try {
    return store?.getItem(BATTERY_KEY) === "1"
  } catch {
    return false
  }
}

export function writeLiveOnBattery(on: boolean, store: Store | null = defaultStore()): void {
  try {
    store?.setItem(BATTERY_KEY, on ? "1" : "0")
  } catch {
    // Storage blocked: the choice lasts until reload.
  }
  if (typeof window !== "undefined") window.dispatchEvent(new Event(CHANGED))
}

export function readActivityMode(store: Store | null = defaultStore()): ActivityMode {
  try {
    const saved = store?.getItem(MODE_KEY)
    return MODES.find((mode) => mode === saved) ?? "live"
  } catch {
    return "live"
  }
}

export function writeActivityMode(mode: ActivityMode, store: Store | null = defaultStore()): void {
  try {
    store?.setItem(MODE_KEY, mode)
  } catch {
    // Storage blocked: the choice lasts until reload.
  }
}

function subscribe(onChange: () => void): () => void {
  window.addEventListener(CHANGED, onChange)
  window.addEventListener("storage", onChange)
  return () => {
    window.removeEventListener(CHANGED, onChange)
    window.removeEventListener("storage", onChange)
  }
}

export function useLiveBackground(): boolean {
  return useSyncExternalStore(subscribe, () => readLiveBackground(), () => false)
}

export function useLiveOnBattery(): boolean {
  return useSyncExternalStore(subscribe, () => readLiveOnBattery(), () => false)
}
