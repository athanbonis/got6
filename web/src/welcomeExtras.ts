import { SETTING_DEFAULTS, type SettingId, type SettingsView, type SettingValue } from "../../src/shared/got6Settings.js"
import type { NotifyPermission } from "./notify.js"

// The saved value, or the default while settings load; locked when company policy set it.
export function settingNow(view: SettingsView | null, id: SettingId): { value: SettingValue; locked: boolean } {
  const found = view?.settings.find((setting) => setting.id === id)
  return { value: found?.value ?? SETTING_DEFAULTS[id], locked: found?.locked ?? false }
}

export const VOICE_AVAILABLE = true

export type ExtraRow = "voice" | "notifications" | "accounts"

export function extraRows(voice: boolean = VOICE_AVAILABLE): ExtraRow[] {
  return voice ? ["voice", "notifications", "accounts"] : ["notifications", "accounts"]
}

const NOTIFY_TEXT: Record<NotifyPermission, string> = {
  granted: "On: you get a notice when an agent needs you.",
  denied: "Blocked in the browser settings.",
  default: "Off. Turn it on when you want it.",
  unsupported: "Not available in this browser.",
}

export function notifyText(permission: NotifyPermission, pref: boolean): string {
  return permission === "granted" && !pref ? NOTIFY_TEXT.default : NOTIFY_TEXT[permission]
}

// Voice turned on during setup: the page reloads when setup closes, to get the policy the speech runtime needs.
export function reloadForVoice(onAtOpen: boolean | null, onNow: boolean): boolean {
  return onAtOpen === false && onNow
}

// The lead's permission mode as two cards in setup, so a new owner picks it before the first ask.
export const LEAD_PERMISSION_CHOICES: readonly { id: "ask" | "auto"; name: string; blurb: string }[] = [
  { id: "ask", name: "Ask first", blurb: "The lead asks before each action. More control, more clicks." },
  { id: "auto", name: "Auto", blurb: "The lead acts alone and you review after. Faster, with less control." },
]

export function leadPermissionCards(value: unknown): { id: "ask" | "auto"; name: string; blurb: string; pressed: boolean }[] {
  const chosen = value === "auto" ? "auto" : "ask"
  return LEAD_PERMISSION_CHOICES.map((choice) => ({ ...choice, pressed: choice.id === chosen }))
}
