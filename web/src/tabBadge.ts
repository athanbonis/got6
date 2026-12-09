const APP_TITLE = "Got6"

// The Lead tab's dot, as it shows in the app: null when nothing waits, or while the owner is on Lead.
export function leadDotShown<T>(dot: T | null, onLead: boolean): T | null {
  return onLead ? null : dot
}

// Bumped when the icons change, so a browser holding an old one fetches them again.
export const ICON_VERSION = "v=4"

// The browser tab: never a number. The favicon gets its dot only when the Lead tab shows one (a card or an
// Allow / Deny waiting, and the owner not on Lead); activity alone never does.
export function tabBadge(leadDot: boolean): { title: string; icon: string } {
  return { title: APP_TITLE, icon: leadDot ? `/favicon-unread.svg?${ICON_VERSION}` : `/favicon.svg?${ICON_VERSION}` }
}
