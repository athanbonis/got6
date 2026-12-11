import { useSyncExternalStore } from "react"
import { KOKORO_VOICES, type KokoroVoice } from "../../src/shared/voiceManifest.js"

// Per browser, like the voices themselves: which Kokoro voice, which browser voice, and whether online browser voices
// (Google's, Microsoft's) may be used. On/off and the engine are Got6 settings (see voiceServer.ts).
export interface SpeakPrefs {
  kokoroVoice: KokoroVoice
  // A SpeechSynthesisVoice.voiceURI, or null for Got6's pick.
  browserVoice: string | null
  allowOnline: boolean
  // "Use Kokoro anyway": Kokoro reads even though its speed check was above the limit. Never set by default;
  // "Check again" and switching engines clear it.
  kokoroAnyway: boolean
}

export const DEFAULT_SPEAK: SpeakPrefs = { kokoroVoice: "af_heart", browserVoice: null, allowOnline: false, kokoroAnyway: false }

export const KOKORO_VOICE_LABELS: Readonly<Record<KokoroVoice, string>> = { af_heart: "Heart (US, female)", am_michael: "Michael (US, male)" }

export function parseSpeakPrefs(raw: string | null): SpeakPrefs {
  if (raw === null) return DEFAULT_SPEAK
  try {
    const value: unknown = JSON.parse(raw)
    if (typeof value !== "object" || value === null || Array.isArray(value)) return DEFAULT_SPEAK
    const kokoro = "kokoroVoice" in value ? KOKORO_VOICES.find((voice) => voice === value.kokoroVoice) : undefined
    const browser = "browserVoice" in value && typeof value.browserVoice === "string" && value.browserVoice.length > 0 ? value.browserVoice : null
    return { kokoroVoice: kokoro ?? DEFAULT_SPEAK.kokoroVoice, browserVoice: browser, allowOnline: "allowOnline" in value && value.allowOnline === true, kokoroAnyway: "kokoroAnyway" in value && value.kokoroAnyway === true }
  } catch {
    return DEFAULT_SPEAK
  }
}

const KEY = "got6.speak"
const CHANGED = "got6:speak-prefs"
let cached: { raw: string | null; prefs: SpeakPrefs } | null = null

export function readSpeakPrefs(): SpeakPrefs {
  let raw: string | null = null
  try {
    raw = window.localStorage.getItem(KEY)
  } catch {
    // Storage blocked: the visit's own value, or defaults.
    return cached?.prefs ?? DEFAULT_SPEAK
  }
  if (cached === null || cached.raw !== raw) cached = { raw, prefs: parseSpeakPrefs(raw) }
  return cached.prefs
}

export function saveSpeakPrefs(prefs: SpeakPrefs): void {
  const raw = JSON.stringify(prefs)
  cached = { raw, prefs }
  try {
    window.localStorage.setItem(KEY, raw)
  } catch {
    // Not saved; the choice still applies for this visit.
  }
  window.dispatchEvent(new Event(CHANGED))
}

function subscribe(listener: () => void): () => void {
  const onStorage = (event: StorageEvent): void => {
    if (event.key === KEY) listener()
  }
  window.addEventListener(CHANGED, listener)
  window.addEventListener("storage", onStorage)
  return () => {
    window.removeEventListener(CHANGED, listener)
    window.removeEventListener("storage", onStorage)
  }
}

export function useSpeakPrefs(): SpeakPrefs {
  return useSyncExternalStore(subscribe, readSpeakPrefs, () => DEFAULT_SPEAK)
}
