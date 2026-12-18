import { useCallback, useEffect, useRef, useState } from "react"
import type { Space } from "../../src/shared/types.js"
import { enterSection, homeRoute, railPress, sectionOf, type LayoutMode } from "./layout.js"
import { routeKey, type Route } from "./route.js"
import type { Section } from "./shortcuts.js"

export interface Sections {
  section: Section
  // The Activity item opened last; marked in the list, not reopened.
  recentItemId: string | null
  enter: (section: Section) => void
  // Where Home was left, for a window that shows no page for the list.
  home: () => Route
  listShown: boolean
  // backToRail: focus returns to the tab that opened the list.
  closeList: (backToRail: boolean) => void
  press: (pressed: Section) => void
  // Home with its list showing: where the Spaces tab's "All spaces" goes on a window that has no page for the list.
  openHomeList: () => void
}

function tabButton(section: Section): HTMLElement | null {
  return document.querySelector<HTMLElement>(`.shell-tab[data-section="${section}"]`)
}

// Home and Activity, where each was left, and the folded list column of narrow windows.
export function useSections(route: Route, shown: Route, spaces: Space[], mode: LayoutMode, navigate: (route: Route) => void): Sections {
  const lastSpaceId = useRef<string | null>(null)
  const lastItemId = useRef<string | null>(null)
  // The route the folded list was opened for, and by which tab; any other route hides it.
  const [listOpenFor, setListOpenFor] = useState<{ key: string; by: Section } | null>(null)
  const key = routeKey(route)
  const section = sectionOf(shown)
  const openedItemId = route.view === "activity" && route.item ? route.item.messageId : null

  // Keyed on the route on purpose: only a move records where a section was left.
  useEffect(() => {
    if (shown.view === "space") lastSpaceId.current = shown.id
    if (openedItemId !== null) lastItemId.current = openedItemId
  }, [key])

  // A phone has a page for the list instead.
  const listShown = mode === "narrow" && listOpenFor?.key === key
  const closeList = useCallback(
    (backToRail: boolean) => {
      if (backToRail && listOpenFor !== null) tabButton(listOpenFor.by)?.focus()
      setListOpenFor(null)
    },
    [listOpenFor],
  )
  const enter = useCallback((next: Section) => navigate(enterSection(next, lastSpaceId.current, spaces)), [navigate, spaces])

  const home = (): Route => homeRoute(lastSpaceId.current, spaces)

  const press = (pressed: Section): void => {
    const outcome = railPress({ mode, section, pressed, listOpen: listShown })
    const next = outcome.go ? enterSection(pressed, lastSpaceId.current, spaces) : route
    if (outcome.go) navigate(next)
    setListOpenFor(outcome.listOpen ? { key: routeKey(next), by: pressed } : null)
  }

  const openHomeList = (): void => {
    const next = enterSection("home", lastSpaceId.current, spaces)
    navigate(next)
    setListOpenFor(mode === "narrow" ? { key: routeKey(next), by: "home" } : null)
  }

  return { openHomeList, section, recentItemId: openedItemId ?? lastItemId.current, enter, home, listShown, closeList, press }
}
