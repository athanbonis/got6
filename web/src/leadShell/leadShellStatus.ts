import type { SpaceActivity } from "../shell/shellLayers.js"

// The line under "Lead" in the top bar: short, so it fits beside the other controls on a phone.
export function leadStatusLine(activities: readonly SpaceActivity[], asks: number, decisions = 0): string {
  // Cards in the deck come first: they are what the owner can answer right here.
  if (decisions > 0) return decisions === 1 ? "1 decision waiting" : `${decisions} decisions waiting`
  const needs = activities.filter((space) => space.needs).length
  if (needs > 0) return needs === 1 ? "1 project needs you" : `${needs} projects need you`
  if (asks > 0) return asks === 1 ? "1 ask waits for you" : `${asks} asks wait for you`
  const working = activities.reduce((sum, space) => sum + space.working, 0)
  if (working > 0) return working === 1 ? "1 agent working" : `${working} agents working`
  return "All quiet"
}
