import { useSyncExternalStore } from "react"
import { speechRuntimeOn, type SettingId, type SettingsView, type SettingValue } from "../../src/shared/got6Settings.js"
import { onSettingsView } from "./settingsFeed.js"
import { fetchSettings, saveSetting } from "./settingsApi.js"

// The Got6 settings the voice features follow: voice input, and reading the lead's replies aloud. Asked once per page
// load (voice input already did that), shared by both. All off until known.
export interface VoiceServer {
  known: boolean
  voiceOn: boolean
  speakOn: boolean
  speakEngine: "browser" | "kokoro"
}

export const VOICE_SERVER_OFF: VoiceServer = { known: false, voiceOn: false, speakOn: false, speakEngine: "browser" }

export function voiceServerFrom(view: SettingsView | null): VoiceServer {
  if (view === null) return VOICE_SERVER_OFF
  const value = (id: SettingId): SettingValue | undefined => view.settings.find((setting) => setting.id === id)?.value
  return { known: true, voiceOn: value("voiceOn") === true, speakOn: value("speakOn") === true, speakEngine: value("speakEngine") === "kokoro" ? "kokoro" : "browser" }
}

// Speaker buttons, auto-speak and the Kokoro worker exist only while this is true.
export function speakingOn(server: VoiceServer): boolean {
  return server.known && server.speakOn
}

// The page policy this page was served with allows the speech runtime (see pageCsp on the server).
export function runtimeAllowed(server: VoiceServer): boolean {
  return speechRuntimeOn((id) => (id === "voiceOn" ? server.voiceOn : id === "speakOn" ? server.speakOn : id === "speakEngine" ? server.speakEngine : undefined))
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
  const same = current.known && current.voiceOn === found.voiceOn && current.speakOn === found.speakOn && current.speakEngine === found.speakEngine
  if (!same) set(found)
}

// Any settings view the page fetches or saves (the Settings page, setup) updates these too.
if (typeof window !== "undefined") onSettingsView(learn)

function ask(): void {
  if (asked) return
  asked = true
  void fetchSettings().then(learn)
}

// Asks the server once per page load. Voice input asks; reading replies aloud only listens (passive), so with it off
// the page makes no request it did not make before.
export function subscribeVoiceServer(listener: () => void, passive = false): () => void {
  if (!passive) ask()
  listeners.add(listener)
  return () => listeners.delete(listener)
}

const subscribePassive = (listener: () => void): (() => void) => subscribeVoiceServer(listener, true)

// What is known so far, without asking the server.
export function usePassiveVoiceServer(): VoiceServer {
  return useSyncExternalStore(subscribePassive, readVoiceServer, () => VOICE_SERVER_OFF)
}

export function readVoiceServer(): VoiceServer {
  return current
}

export function useVoiceServer(): VoiceServer {
  return useSyncExternalStore(subscribeVoiceServer, readVoiceServer, () => VOICE_SERVER_OFF)
}

type VoiceSettingId = "voiceOn" | "speakOn" | "speakEngine"

// Saves one setting. Reloads the page when the new value needs the looser page policy this page was not served with.
export async function saveVoiceServer(id: VoiceSettingId, value: boolean | "browser" | "kokoro"): Promise<boolean> {
  const served = atLoad ?? VOICE_SERVER_OFF
  const saved = await saveSetting(id, value)
  if (!saved.ok) return false
  // The saved view already reached learn() through the settings feed.
  if (runtimeAllowed(voiceServerFrom(saved.view)) && !runtimeAllowed(served)) window.location.reload()
  return true
}
