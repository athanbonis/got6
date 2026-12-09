import type { Message, Space } from "../../src/shared/types.js"
import type { Route } from "./route.js"
import type { Section } from "./shortcuts.js"

export type LayoutMode = "wide" | "narrow" | "compact"
export type ListKind = "spaces" | "activity"

const WIDE_MIN_PX = 900
const NARROW_MIN_PX = 560

// Narrow: the list column folds behind the rail. Compact: the rail moves to the bottom too.
export function layoutMode(width: number): LayoutMode {
  if (width >= WIDE_MIN_PX) return "wide"
  return width >= NARROW_MIN_PX ? "narrow" : "compact"
}

export function sectionOf(route: Route): Section {
  return route.view === "activity" ? "activity" : "home"
}

export function listFor(section: Section): ListKind {
  return section === "activity" ? "activity" : "spaces"
}

// listOpen only matters where the list column is folded away.
export function railPress(input: { mode: LayoutMode; section: Section; pressed: Section; listOpen: boolean }): { go: boolean; listOpen: boolean } {
  const { mode, section, pressed, listOpen } = input
  if (mode === "wide") return { go: pressed !== section, listOpen: false }
  return pressed === section ? { go: false, listOpen: !listOpen } : { go: true, listOpen: true }
}

export function homeRoute(lastSpaceId: string | null, spaces: Space[]): Route {
  if (lastSpaceId !== null && spaces.some((space) => space.id === lastSpaceId)) return { view: "space", id: lastSpaceId }
  return spaces.length > 0 ? { view: "space", id: spaces[0].id } : { view: "none" }
}

// Rail, shortcuts and steps enter Activity without an item: only opening one marks its channel read.
export function enterSection(section: Section, lastSpaceId: string | null, spaces: Space[]): Route {
  return section === "home" ? homeRoute(lastSpaceId, spaces) : { view: "activity" }
}

// An item from the address must fit the state: its message in its space, or a known space when not loaded.
export function activityTarget(route: Route, messages: Message[], spaces: Space[]): { spaceId: string; messageId: string; loaded: boolean } | null {
  if (route.view !== "activity" || !route.item) return null
  const { spaceId, messageId } = route.item
  if (spaceId === "" || messageId === "") return null
  const message = messages.find((candidate) => candidate.id === messageId)
  if (message !== undefined) return message.workspaceId === spaceId ? { spaceId, messageId, loaded: true } : null
  return spaces.some((space) => space.id === spaceId) ? { spaceId, messageId, loaded: false } : null
}

// Keeps Tab inside an overlay: the index to move to, or null to let the browser move.
export function trapTarget(count: number, index: number, backwards: boolean): number | null {
  if (count === 0) return null
  if (index === -1) return backwards ? count - 1 : 0
  if (backwards) return index === 0 ? count - 1 : null
  return index === count - 1 ? 0 : null
}
