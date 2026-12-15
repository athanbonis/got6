// Who else has the app open, as /api/state shows it to one page.

// The name the desk's own pages go by.
export const DESK_DEVICE_NAME = "This PC"
// The header a page sends with each call: its own random id for this page load.
export const TAB_HEADER = "x-got6-tab"

export interface PresenceView {
  // Other pages typing to an agent now; never the asking page itself.
  typing: { paneId: string; device: string }[]
  // Devices with a page in use in the last two minutes, the asking one included.
  devices: string[]
  // Talk is on on one page per Lead; mine: on this page. n goes up each time it moves, so a page can tell an older read.
  talk: { device: string; mine: boolean; n: number } | null
}

// A page's tab id: short letters, digits, "-" and "_" only.
export function cleanTabId(value: unknown): string | null {
  return typeof value === "string" && /^[A-Za-z0-9_-]{1,40}$/.test(value) ? value : null
}
