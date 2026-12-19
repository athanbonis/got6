import type { LayoutMode } from "../layout.js"
import type { Route } from "../route.js"

// With the new lead shell on a desktop window, the Lead/Spaces tabs leave the top bar: the exploded rings and the projects rail cover Spaces. Pure.

interface Where {
  pref: boolean
  mode: LayoutMode
}

// The top bar's tabs. Phones keep their bottom bar either way.
export function topNavShown(where: Where): boolean {
  return !(where.pref && where.mode !== "compact")
}

// Without the tabs, any view but Lead needs its own way back to Lead.
export function leadReturnShown(where: Where, route: Route): boolean {
  return !topNavShown(where) && route.view !== "lead"
}

// The Spaces view is gone with the tabs: a link or a Back onto it lands on Lead with the rings open. Null: leave the route alone.
export function spacesLanding(where: Where, route: Route): Route | null {
  return !topNavShown(where) && route.view === "spaces" ? { view: "lead" } : null
}
