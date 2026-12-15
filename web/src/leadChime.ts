import { isQuietReply } from "../../src/shared/quietReply.js"
import { useSyncExternalStore } from "react"
import type { Message } from "../../src/shared/types.js"

// A short soft chime for a new lead message while the Got6 window is unfocused. Made with Web Audio, no file.

const KEY = "got6:leadSound"
const CHANGED = "got6:lead-sound"

type Store = Pick<Storage, "getItem" | "setItem">

function defaultStore(): Store | null {
  try {
    return window.localStorage
  } catch {
    return null
  }
}

// On unless this browser turned it off.
export function readLeadSound(store: Store | null = defaultStore()): boolean {
  try {
    return store?.getItem(KEY) !== "0"
  } catch {
    return true
  }
}

export function writeLeadSound(on: boolean, store: Store | null = defaultStore()): void {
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

export function useLeadSound(): boolean {
  return useSyncExternalStore(subscribe, () => readLeadSound(), () => true)
}

export interface ChimeInput {
  sound: boolean
  hidden: boolean
  message: Message
  notified: ReadonlySet<string>
  leadPaneId: string | null
  after?: string | null
}

// A new message from the lead, with the window out of focus: the moment a notification would fire.
export function shouldChime({ sound, hidden, message, notified, leadPaneId, after = null }: ChimeInput): boolean {
  if (!sound || !hidden || leadPaneId === null || notified.has(message.id)) return false
  if (message.kind !== "reply" || message.paneId !== leadPaneId || isQuietReply(message)) return false
  return after === null || message.at > after
}

// Two soft sine notes, a fifth apart: [frequency in Hz, start in seconds].
export const CHIME_NOTES: ReadonlyArray<readonly [number, number]> = [
  [659.25, 0],
  [987.77, 0.11],
]

// Fails silently: no Web Audio, or the browser blocks audio until the page was used.
export function playChime(): void {
  try {
    const Context = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
    if (Context === undefined) return
    const context = new Context()
    if (context.state === "suspended") {
      void context.close().catch(() => undefined)
      return
    }
    const now = context.currentTime
    for (const [frequency, start] of CHIME_NOTES) {
      const oscillator = context.createOscillator()
      const gain = context.createGain()
      oscillator.type = "sine"
      oscillator.frequency.value = frequency
      gain.gain.setValueAtTime(0.0001, now + start)
      gain.gain.exponentialRampToValueAtTime(0.08, now + start + 0.02)
      gain.gain.exponentialRampToValueAtTime(0.0001, now + start + 0.45)
      oscillator.connect(gain).connect(context.destination)
      oscillator.start(now + start)
      oscillator.stop(now + start + 0.5)
    }
    window.setTimeout(() => void context.close().catch(() => undefined), 1200)
  } catch {
    // Audio not available; nothing to do.
  }
}
