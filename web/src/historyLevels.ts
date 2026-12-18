import { hashFor, parseHash, type Route } from "./route.js"

// Progress opens over the screen it came from, so Back returns there.
function onTop(route: Route): boolean {
  return route.view === "space" && route.page === "progress"
}

// Phones: where Back leads. A page sits on its space, a space and Activity sit on the Spaces tab, and the plain list sits on it too.
// Progress opened from a link sits on Lead.
export function levelsOf(route: Route): string[] {
  if (onTop(route)) return [hashFor({ view: "lead" }), hashFor(route)]
  const list = hashFor({ view: "spaces" })
  if (route.view === "activity") return [list, hashFor(route)]
  if (route.view === "spaces" && route.all) return [list, hashFor(route)]
  if (route.view !== "space") return [hashFor(route)]
  const space = hashFor({ view: "space", id: route.id })
  return route.page === undefined ? [list, space] : [list, space, hashFor(route)]
}

// Where a move lands from these levels: Progress goes on top of them (over another Progress, in its place).
export function levelsFrom(route: Route, from: readonly string[] | null): string[] {
  const last = from?.at(-1)
  if (!onTop(route) || from === null || last === undefined) return levelsOf(route)
  const below = onTop(parseHash(last)) ? from.slice(0, -1) : from
  return below.length === 0 ? levelsOf(route) : [...below, hashFor(route)]
}

// One step up; null at the top, where Back is the browser's own.
export function levelAbove(route: Route): Route | null {
  if (route.view === "space") return route.page === undefined ? { view: "spaces" } : { view: "space", id: route.id }
  return route.view === "activity" || (route.view === "spaces" && route.all) ? { view: "spaces" } : null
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
