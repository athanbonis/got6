import { useSyncExternalStore } from "react"
import type { SettingsView } from "../../src/shared/got6Settings.js"
import { fetchSettings, saveSetting } from "./settingsApi.js"

// Model and language are per browser (the model files are too). On/off is the Got6 setting voiceOn, off by default:
// the server loosens the page policy for the speech model only while it is on.
export type ModelPref = "auto" | "large" | "small"
export interface VoicePrefs {
  on: boolean
  model: ModelPref
  language: string
}
export const DEFAULT_VOICE: VoicePrefs = { on: false, model: "auto", language: "auto" }

export const LANGUAGES: readonly { code: string; label: string; name: string | null }[] = [
  { code: "auto", label: "Detect automatically", name: null },
  { code: "en", label: "English", name: "english" },
  { code: "de", label: "German", name: "german" },
  { code: "fr", label: "French", name: "french" },
  { code: "es", label: "Spanish", name: "spanish" },
  { code: "it", label: "Italian", name: "italian" },
  { code: "pt", label: "Portuguese", name: "portuguese" },
  { code: "nl", label: "Dutch", name: "dutch" },
  { code: "el", label: "Greek", name: "greek" },
  { code: "pl", label: "Polish", name: "polish" },
  { code: "tr", label: "Turkish", name: "turkish" },
  { code: "ru", label: "Russian", name: "russian" },
  { code: "ja", label: "Japanese", name: "japanese" },
  { code: "zh", label: "Chinese", name: "chinese" },
]

// The language name Whisper wants, or null to let it detect.
export function languageName(code: string): string | null {
  return LANGUAGES.find((language) => language.code === code)?.name ?? null
}

export function parseVoicePrefs(raw: string | null): VoicePrefs {
  if (raw === null) return DEFAULT_VOICE
  try {
    const value: unknown = JSON.parse(raw)
    if (typeof value !== "object" || value === null || Array.isArray(value)) return DEFAULT_VOICE
    const on = "on" in value && value.on === true
    const model = "model" in value && (value.model === "large" || value.model === "small") ? value.model : "auto"
    const code = "language" in value && typeof value.language === "string" ? value.language : "auto"
    return { on, model, language: LANGUAGES.some((language) => language.code === code) ? code : "auto" }
  } catch {
    return DEFAULT_VOICE
  }
}

// The Got6 setting voiceOn; false until known.
export function voiceOnFrom(view: SettingsView | null): boolean {
  return view?.settings.some((setting) => setting.id === "voiceOn" && setting.value === true) ?? false
}

// A saved "on" in this browser alone never turns voice on: the page policy follows the Got6 setting.
export function withServerOn(prefs: VoicePrefs, on: boolean): VoicePrefs {
  return { ...prefs, on }
}

export function serializeVoicePrefs(prefs: VoicePrefs): string {
  return JSON.stringify(prefs)
}

const KEY = "got6.voice"
const listeners = new Set<() => void>()
// Storage can be blocked, so the visit's own value is kept too.
let session: VoicePrefs | null = null

let serverOn = false
let asked = false

function notify(): void {
  for (const listener of listeners) listener()
}

// Asks the server once per page load whether voice is on.
function askServer(): void {
  if (asked) return
  asked = true
  void fetchSettings().then((view) => {
    serverOn = voiceOnFrom(view)
    session = null
    notify()
  })
}

export function readVoicePrefs(): VoicePrefs {
  if (session !== null) return session
  let local = DEFAULT_VOICE
  try {
    local = parseVoicePrefs(window.localStorage.getItem(KEY))
  } catch {
    // Storage blocked: defaults.
  }
  session = withServerOn(local, serverOn)
  return session
}

// Saves model and language here; on/off goes to the Got6 setting. Turning voice on reloads the page so it gets the
// policy the speech model needs; false when the setting could not be saved.
export async function saveVoicePrefs(prefs: VoicePrefs): Promise<boolean> {
  try {
    window.localStorage.setItem(KEY, serializeVoicePrefs(prefs))
  } catch {
    // Not saved; the choice still applies for this visit.
  }
  if (prefs.on !== serverOn) {
    const saved = await saveSetting("voiceOn", prefs.on)
    if (!saved.ok) return false
    serverOn = prefs.on
    if (prefs.on) {
      window.location.reload()
      return true
    }
  }
  session = withServerOn(prefs, serverOn)
  notify()
  return true
}

function subscribe(listener: () => void): () => void {
  askServer()
  listeners.add(listener)
  const onStorage = (event: StorageEvent): void => {
    if (event.key === KEY) {
      session = null
      listener()
    }
  }
  window.addEventListener("storage", onStorage)
  return () => {
    listeners.delete(listener)
    window.removeEventListener("storage", onStorage)
  }
}

export function useVoicePrefs(): readonly [VoicePrefs, (next: VoicePrefs) => Promise<boolean>] {
  return [useSyncExternalStore(subscribe, readVoicePrefs, () => DEFAULT_VOICE), saveVoicePrefs]
}
