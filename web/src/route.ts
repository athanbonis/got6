import { useCallback, useEffect, useState } from "react"

export type ActivityItem = { spaceId: string; messageId: string }
export type Route = { view: "activity"; item?: ActivityItem } | { view: "space"; id: string } | { view: "lead" } | { view: "settings" } | { view: "none" }

const SPACE_PREFIX = "#/space/"
const ACTIVITY = "#/activity"
const ACTIVITY_PREFIX = `${ACTIVITY}/`
// Lead is the home page; old Today, Brief and Board links open it.
const OLD_BRIEF = "#/brief"
const LEAD = "#/lead"
const SETTINGS = "#/settings"
const TODAY = "#/today"
const OLD_BOARD = "#/board"

function decode(part: string): string | null {
  try {
    return decodeURIComponent(part)
  } catch {
    return null
  }
}

function parseActivity(rest: string): Route {
  const parts = rest.split("/")
  if (parts.length !== 2) return { view: "activity" }
  const spaceId = decode(parts[0])
  const messageId = decode(parts[1])
  return spaceId === null || messageId === null ? { view: "activity" } : { view: "activity", item: { spaceId, messageId } }
}

// An old Today, Brief or Board address, rewritten to Lead's own.
export function isOldHomeHash(hash: string): boolean {
  return hash === TODAY || hash === OLD_BRIEF || hash === OLD_BOARD
}

export function parseHash(hash: string): Route {
  if (hash === ACTIVITY) return { view: "activity" }
  if (hash === SETTINGS) return { view: "settings" }
  if (hash === LEAD || isOldHomeHash(hash)) return { view: "lead" }
  if (hash.startsWith(ACTIVITY_PREFIX)) return parseActivity(hash.slice(ACTIVITY_PREFIX.length))
  if (hash.startsWith(SPACE_PREFIX)) {
    const id = decode(hash.slice(SPACE_PREFIX.length))
    return id === null ? { view: "none" } : { view: "space", id }
  }
  return { view: "none" }
}

export function hashFor(route: Route): string {
  if (route.view === "activity") {
    return route.item ? `${ACTIVITY_PREFIX}${encodeURIComponent(route.item.spaceId)}/${encodeURIComponent(route.item.messageId)}` : ACTIVITY
  }
  if (route.view === "space") return SPACE_PREFIX + encodeURIComponent(route.id)
  if (route.view === "lead") return LEAD
  if (route.view === "settings") return SETTINGS
  return ""
}

// The Activity page: #/activity without an item. An item's address opens its message instead.
export function isActivityPage(route: Route): boolean {
  return route.view === "activity" && route.item === undefined
}

export function routeKey(route: Route): string {
  return hashFor(route)
}

// Replaces the address without a new history entry, so Back skips a redirect.
export function replaceRoute(next: Route): void {
  const { pathname, search } = window.location
  window.location.replace(`${pathname}${search}${hashFor(next) || "#"}`)
}

export function useRoute(): [Route, (route: Route) => void] {
  const [route, setRoute] = useState<Route>(() => parseHash(window.location.hash))
  useEffect(() => {
    const onChange = (): void => setRoute(parseHash(window.location.hash))
    window.addEventListener("hashchange", onChange)
    return () => window.removeEventListener("hashchange", onChange)
  }, [])
  const navigate = useCallback((next: Route) => {
    window.location.hash = hashFor(next)
  }, [])
  return [route, navigate]
}
