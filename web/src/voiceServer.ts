import { useSyncExternalStore } from "react"
import { speechRuntimeOn, type SettingId, type SettingsView, type SettingValue } from "../../src/shared/got6Settings.js"
import { onSettingsView } from "./settingsFeed.js"
import { fetchSettings, saveSetting } from "./settingsApi.js"

// The Got6 settings the voice features follow: voice input, and the voice the Read aloud buttons use. Asked once per
// page load (voice input already did that), shared by both. Off and the browser voice until known.
export interface VoiceServer {
  known: boolean
  voiceOn: boolean
  speakEngine: "browser" | "kokoro"
  // Talk mode (beta).
  talkOn: boolean
}

export const VOICE_SERVER_OFF: VoiceServer = { known: false, voiceOn: false, speakEngine: "browser", talkOn: false }

export function voiceServerFrom(view: SettingsView | null): VoiceServer {
  if (view === null) return VOICE_SERVER_OFF
  const value = (id: SettingId): SettingValue | undefined => view.settings.find((setting) => setting.id === id)?.value
  return { known: true, voiceOn: value("voiceOn") === true, speakEngine: value("speakEngine") === "kokoro" ? "kokoro" : "browser", talkOn: value("talkOn") === true }
}

// The Talk button shows only with Talk mode on and voice input on (it listens through voice input's model).
export function talkShown(server: VoiceServer): boolean {
  return server.known && server.talkOn && server.voiceOn
}

// The page policy this page was served with allows the speech runtime (see pageCsp on the server).
export function runtimeAllowed(server: VoiceServer): boolean {
  return speechRuntimeOn((id) => (id === "voiceOn" ? server.voiceOn : id === "speakEngine" ? server.speakEngine : undefined))
}

let current: VoiceServer = VOICE_SERVER_OFF
// What the page was served with: a change that needs the looser policy reloads the page.
let atLoad: VoiceServer | null = null
let asked = false
const listeners = new Set<() => void>()

function set(next: VoiceServer): void {
  current = next
  for (const listener of listeners) listener()
}

function learn(view: SettingsView | null): void {
  const found = voiceServerFrom(view)
  if (!found.known) return
  atLoad ??= found
  const same = current.known && current.voiceOn === found.voiceOn && current.speakEngine === found.speakEngine && current.talkOn === found.talkOn
  if (!same) set(found)
}

// Any settings view the page fetches or saves (the Settings page, setup) updates these too.
if (typeof window !== "undefined") onSettingsView(learn)

let asking: Promise<void> | null = null
function ask(): Promise<void> {
  if (asked) return asking ?? Promise.resolve()
  asked = true
  asking = fetchSettings().then(learn)
  return asking
}

// The settings when a Read aloud button is clicked: what is known, else asked then (once per page load).
export async function voiceServerNow(): Promise<VoiceServer> {
  if (!current.known) await ask()
  return current
}

// Asks the server once per page load (voice input and Settings > Voice). The Read aloud buttons do not subscribe: until
// one is clicked they make no request.
export function subscribeVoiceServer(listener: () => void): () => void {
  void ask()
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function readVoiceServer(): VoiceServer {
  return current
}

export function useVoiceServer(): VoiceServer {
  return useSyncExternalStore(subscribeVoiceServer, readVoiceServer, () => VOICE_SERVER_OFF)
}

type VoiceSettingId = "voiceOn" | "speakEngine" | "talkOn"

// Saves one setting. Reloads the page when the new value needs the looser page policy this page was not served with.
export async function saveVoiceServer(id: VoiceSettingId, value: boolean | "browser" | "kokoro"): Promise<boolean> {
  const served = atLoad ?? VOICE_SERVER_OFF
  const saved = await saveSetting(id, value)
  if (!saved.ok) return false
  // The saved view already reached learn() through the settings feed.
  if (runtimeAllowed(voiceServerFrom(saved.view)) && !runtimeAllowed(served)) window.location.reload()
  return true
}
