import type { ActionIconName } from "./actionIcons.js"

export type ProfileItemId = "settings" | "usage" | "setup" | "guide" | "whatsNew" | "reportBug" | "shortcuts"
export interface ProfileItem {
  id: ProfileItemId
  label: string
  icon: ActionIconName
  // Opens a dialog, so the button says so.
  popup: boolean
  // Shown on phones only: on wider screens the top bar has the way in.
  phoneOnly?: boolean
}

// What stays in the profile menu, in order. The usage readout sits between the two lists.
export const PROFILE_ITEMS_BEFORE_USAGE: readonly ProfileItem[] = [
  { id: "settings", label: "Settings", icon: "details", popup: false },
  { id: "usage", label: "Usage", icon: "details", popup: false, phoneOnly: true },
  { id: "setup", label: "Setup…", icon: "check", popup: true },
  { id: "guide", label: "How Got6 works", icon: "details", popup: true },
  { id: "whatsNew", label: "What's new", icon: "details", popup: true },
  { id: "reportBug", label: "Report a bug…", icon: "details", popup: true },
]
export const PROFILE_ITEMS_AFTER_USAGE: readonly ProfileItem[] = [{ id: "shortcuts", label: "Keyboard shortcuts", icon: "keyboard", popup: true }]
