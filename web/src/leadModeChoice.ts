import type { SettingsView } from "../../src/shared/got6Settings.js"
import { settingNow } from "./welcomeExtras.js"

export type LeadModeChoice = "ask" | "auto"

// The lead's own mode (Settings' "Lead permission mode"), as the switch in its chat shows it.
export function leadModeNow(view: SettingsView | null): { mode: LeadModeChoice; locked: string | null } | null {
  if (view === null) return null
  const { value, locked } = settingNow(view, "leadPermissionMode")
  const why = view.settings.find((setting) => setting.id === "leadPermissionMode")?.lockedWhy
  return { mode: value === "auto" ? "auto" : "ask", locked: locked ? (why ?? "Locked.") : null }
}

export const LEAD_MODE_BUTTONS: readonly { mode: LeadModeChoice; label: string; title: string }[] = [
  { mode: "ask", label: "Ask", title: "The lead asks before each action." },
  { mode: "auto", label: "Auto", title: "The lead acts alone. If Claude Code blocks something, you get a card." },
]

// The phone's top-bar label: the word for the mode it is in.
export function leadModeLabel(mode: LeadModeChoice): string {
  return LEAD_MODE_BUTTONS.find((button) => button.mode === mode)?.label ?? "Ask"
}
