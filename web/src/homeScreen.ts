import { pairCodeFromLocation } from "./deviceView.js"
import { cleanCode } from "./phoneView.js"

// Got6 opened from the Home Screen: no address bar, no browser menu, and its own sign-in.
export function isStandalone(): boolean {
  return window.matchMedia("(display-mode: standalone)").matches || (navigator as { standalone?: boolean }).standalone === true
}

export const HOME_SCREEN_HINT = "Open your browser's Share menu and pick Add to Home Screen. The app signs in on its own: pair it once with a new code from the PC."

// A phone or tablet's browser tab. Not the PC, and not once it runs from the Home Screen.
export function showsHomeScreenHint(page: { onHost: boolean; handheld: boolean; standalone: boolean }): boolean {
  return !page.onHost && page.handheld && !page.standalone
}

// What lands in the code field: typed, pasted as "ABCD 2345", or the whole pairing link.
export function codeFromInput(text: string): string {
  const value = text.trim()
  if (!value.includes("://")) return cleanCode(value)
  try {
    const url = new URL(value)
    return pairCodeFromLocation(url.pathname, url.hash) ?? ""
  } catch {
    return ""
  }
}
