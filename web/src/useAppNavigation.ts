import { useCallback, useEffect, useRef, type RefObject } from "react"
import { composerTakesFocus } from "./chatLayout.js"
import { noHover } from "./mediaMatch.js"
import type { Route } from "./route.js"
import type { Stop } from "./shortcuts.js"

export interface AppNavigation {
  navigateTo: (next: Route) => void
  takeFocus: (spaceId: string) => boolean
  // A keyboard move between stops; from the sidebar, focus stays there.
  go: (stop: Stop | null) => boolean
}

function sidebarHasFocus(): boolean {
  const active = document.activeElement
  return active instanceof Element && active.closest(".sidebar") !== null
}

export function useAppNavigation(route: Route, navigate: (next: Route) => void, dialogOpen: RefObject<boolean>): AppNavigation {
  // The space Alt+arrows moved to from the sidebar; focus stays in the sidebar for more browsing.
  const keptInSidebar = useRef<string | null>(null)

  const navigateTo = useCallback(
    (next: Route) => {
      keptInSidebar.current = null
      navigate(next)
    },
    [navigate],
  )
  // Back, Forward or any later move clears it; only the move it was set for keeps it.
  useEffect(() => {
    if (route.view !== "space" || route.id !== keptInSidebar.current) keptInSidebar.current = null
  }, [route])
  const takeFocus = useCallback(
    (spaceId: string) => composerTakesFocus({ dialogOpen: dialogOpen.current, keptInSidebar: keptInSidebar.current === spaceId, touch: noHover() }),
    [],
  )

  const go = (stop: Stop | null): boolean => {
    if (stop === null) return false
    keptInSidebar.current = stop.view === "space" && sidebarHasFocus() ? stop.id : null
    navigate(stop)
    return true
  }

  return { navigateTo, takeFocus, go }
}
