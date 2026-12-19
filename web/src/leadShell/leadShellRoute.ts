import type { LayoutMode } from "../layout.js"
import type { Route } from "../route.js"

// With the new lead shell on, the Lead/Spaces tabs are gone (top bar on desktop, bottom bar on phones): the exploded rings cover Spaces. Pure.

interface Where {
  pref: boolean
  mode: LayoutMode
}

// The top bar's tabs (not on phones, which have a bottom bar instead).
export function topNavShown(where: Where): boolean {
  return !(where.pref && where.mode !== "compact")
}

// Phones: the bottom bar, only with the switch off.
export function bottomNavShown(where: Where): boolean {
  return !(where.pref && where.mode === "compact")
}

// Without the tabs, any view but Lead needs its own way back to Lead (desktop: a top bar button; phones: their pages' Back).
export function leadReturnShown(where: Where, route: Route): boolean {
  return !topNavShown(where) && route.view !== "lead"
}

// The Spaces view is gone with the tabs: a link or a Back onto it lands on Lead with the rings open. Null: leave the route alone.
export function spacesLanding(where: Where, route: Route): Route | null {
  return where.pref && route.view === "spaces" ? { view: "lead" } : null
}

// The Lead tab's dot lives on the Back buttons of a phone's pages instead, so the signal is still there off Lead.
export function backDot<T>(where: Where, leadDot: T | null): T | null {
  return where.pref && where.mode === "compact" ? leadDot : null
}
