import type { Route } from "../route.js"

// The lead shell has no Lead/Spaces tabs, at any width: the exploded rings cover Spaces, and the pages' Back buttons lead back. Pure.

// There is no Spaces view: a link or a Back onto it lands on Lead with the rings open. Null: leave the route alone.
export function spacesLanding(route: Route): Route | null {
  return route.view === "spaces" ? { view: "lead" } : null
}
