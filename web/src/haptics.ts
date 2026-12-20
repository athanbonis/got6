import { useSyncExternalStore } from "react"

// A light tap on a phone for a tap that matters: Allow/Deny, a card's button, Send.
// Android: navigator.vibrate from tap(). iPhone (iOS 18+): Safari has no vibrate; only the finger's own tap on a
// switch checkbox's label ticks. Since iOS 26.5 a label.click() from script is untrusted and silent, so each button
// carries an invisible switch label (HapticHit) that the real tap lands on. Desktop: nothing. Never throws.

const KEY = "got6:haptics"
const CHANGED = "got6:haptics-changed"
const TICK_MS = 10

type Store = Pick<Storage, "getItem" | "setItem">

export interface HapticEnv {
  on: boolean
  touch: boolean
  vibrate: boolean
  ios: boolean
}

export type HapticMethod = "vibrate" | "switch" | "none"

// Pure: which way to tap, if any. Desktop Chrome has vibrate too, so touch comes first.
export function hapticMethod(env: HapticEnv): HapticMethod {
  if (!env.on || !env.touch) return "none"
  if (env.vibrate) return "vibrate"
  if (env.ios) return "switch"
  return "none"
}

// An iPhone or iPad; iPadOS says "Macintosh" but has touch points.
export function isIos(userAgent: string, maxTouchPoints: number): boolean {
  return /iPhone|iPad|iPod/.test(userAgent) || (/Macintosh/.test(userAgent) && maxTouchPoints > 1)
}

// A stored choice wins; without one, on only for touch devices.
export function hapticsOn(stored: string | null, touch: boolean): boolean {
  if (stored === "1") return true
  if (stored === "0") return false
  return touch
}

function defaultStore(): Store | null {
  try {
    return window.localStorage
  } catch {
    return null
  }
}

function isTouch(): boolean {
  try {
    if (typeof window === "undefined") return false
    return (navigator.maxTouchPoints ?? 0) > 0 && window.matchMedia?.("(pointer: coarse)").matches === true
  } catch {
    return false
  }
}

export function readHaptics(store: Store | null = defaultStore()): boolean {
  let stored: string | null = null
  try {
    stored = store?.getItem(KEY) ?? null
  } catch {
    stored = null
  }
  return hapticsOn(stored, isTouch())
}

export function writeHaptics(on: boolean, store: Store | null = defaultStore()): void {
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

export function useHaptics(): boolean {
  return useSyncExternalStore(subscribe, () => readHaptics(), () => false)
}

function deviceMethod(on: boolean): HapticMethod {
  return hapticMethod({
    on,
    touch: isTouch(),
    vibrate: typeof navigator.vibrate === "function",
    ios: isIos(navigator.userAgent, navigator.maxTouchPoints ?? 0),
  })
}

// True where buttons should carry the invisible switch label: iPhone with haptics on.
export function useHapticSwitch(): boolean {
  const on = useHaptics()
  try {
    return typeof window !== "undefined" && deviceMethod(on) === "switch"
  } catch {
    return false
  }
}

// Call straight from a tap's handler, before any await. Android only; iPhone ticks through HapticHit.
export function tap(): void {
  try {
    // The iPhone tick comes from the tap landing on HapticHit, not from here.
    if (deviceMethod(readHaptics()) === "vibrate") navigator.vibrate(TICK_MS)
  } catch {
    // No tap; nothing else changes.
  }
}
