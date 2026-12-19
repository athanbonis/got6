import type { LayoutMode } from "../layout.js"
import type { Route } from "../route.js"

// The lead shell has no Lead/Spaces tabs (no top tabs on desktop, no bottom bar on phones): the exploded rings cover Spaces. Pure.

// Without the tabs, any view but Lead needs its own way back to Lead (desktop: a top bar button; phones: their pages' Back).
export function leadReturnShown(route: Route): boolean {
  return route.view !== "lead"
}

// There is no Spaces view: a link or a Back onto it lands on Lead with the rings open. Null: leave the route alone.
export function spacesLanding(route: Route): Route | null {
  return route.view === "spaces" ? { view: "lead" } : null
}

// The Lead dot lives on the Back buttons of a phone's pages, so the signal is still there off Lead.
export function backDot<T>(mode: LayoutMode, leadDot: T | null): T | null {
  return mode === "compact" ? leadDot : null
}
