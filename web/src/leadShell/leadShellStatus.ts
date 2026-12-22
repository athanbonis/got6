import type { SpaceActivity } from "../shell/shellLayers.js"

// The line under "Lead" in the top bar: at most about 12 characters, so it fits beside the preset chip on a 390 px phone.
// The screen-reader summary (shellSummary) keeps the long form.
export function leadStatusLine(activities: readonly SpaceActivity[], asks: number, decisions = 0): string {
  // Cards in the deck come first: they are what the owner can answer right here.
  if (decisions > 0) return `${decisions} to decide`
  const needs = activities.filter((space) => space.needs).length
  if (needs > 0) return needs === 1 ? "1 needs you" : `${needs} need you`
  if (asks > 0) return asks === 1 ? "1 ask" : `${asks} asks`
  const working = activities.reduce((sum, space) => sum + space.working, 0)
  if (working > 0) return `${working} working`
  return "All quiet"
}
