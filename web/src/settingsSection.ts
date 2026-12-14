// The Settings section that is open, kept for this browser tab. Turning voice on reloads the page (the speech runtime
// needs a looser page policy); without this the owner came back on General instead of Voice.
const STORAGE_KEY = "got6.settingsSection"
const FIRST = "general"

// A stored id counts only if it is still a section; else General.
export function pickSection(stored: string | null, known: readonly string[]): string {
  return stored !== null && known.includes(stored) ? stored : FIRST
}

export function readSettingsSection(known: readonly string[]): string {
  try {
    return pickSection(window.sessionStorage.getItem(STORAGE_KEY), known)
  } catch {
    return FIRST
  }
}

export function writeSettingsSection(id: string): void {
  try {
    window.sessionStorage.setItem(STORAGE_KEY, id)
  } catch {
    // Not remembered; the section still shows on this page.
  }
}
