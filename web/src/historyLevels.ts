import { hashFor, type Route } from "./route.js"

// Phones: where Back leads. A page sits on its space, and a space and Activity sit on the Spaces tab.
export function levelsOf(route: Route): string[] {
  const list = hashFor({ view: "spaces" })
  if (route.view === "activity") return [list, hashFor(route)]
  if (route.view !== "space") return [hashFor(route)]
  const space = hashFor({ view: "space", id: route.id })
  return route.page === undefined ? [list, space] : [list, space, hashFor(route)]
}

// One step up; null at the top, where Back is the browser's own.
export function levelAbove(route: Route): Route | null {
  if (route.view === "space") return route.page === undefined ? { view: "spaces" } : { view: "space", id: route.id }
  return route.view === "activity" ? { view: "spaces" } : null
}

export interface Move {
  // Entries to step back over first.
  back: number
  // Then the entry there becomes this one, or stays when null.
  replace: string | null
  // Then these go on top.
  push: string[]
}

// From one place to another so that each level keeps exactly one history entry: going up steps back,
// going sideways takes over the entry, and another tab starts on top. instead: take over the entry in any case.
export function moveBetween(from: readonly string[], to: readonly string[], instead = false): Move {
  let same = 0
  while (same < from.length && same < to.length && from[same] === to[same]) same += 1
  if (same === 0) return instead ? { back: from.length - 1, replace: to[0], push: to.slice(1) } : { back: 0, replace: null, push: [...to] }
  const above = from.length - same
  const rest = to.slice(same)
  if (above === 0 || rest.length === 0) return { back: above, replace: null, push: rest }
  return { back: above - 1, replace: rest[0], push: rest.slice(1) }
}
