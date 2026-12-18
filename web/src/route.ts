import { useCallback, useEffect, useState } from "react"
import { layoutMode } from "./layout.js"
import { phoneHistory } from "./phoneHistory.js"
import { isSpacePage, type SpacePage } from "./spacePages.js"

export type ActivityItem = { spaceId: string; messageId: string }
export type Route = { view: "activity"; item?: ActivityItem } | { view: "space"; id: string; page?: SpacePage } | { view: "spaces"; all?: true } | { view: "lead" } | { view: "settings" } | { view: "usage" } | { view: "none" }

const SPACE_PREFIX = "#/space/"
// The Spaces tab: the shell with its layers. #/spaces/all is the plain list of spaces, a page of its own on phones.
const SPACES = "#/spaces"
const SPACES_ALL = "#/spaces/all"
const ACTIVITY = "#/activity"
const ACTIVITY_PREFIX = `${ACTIVITY}/`
// Lead is the home page; old Today, Brief and Board links open it.
const OLD_BRIEF = "#/brief"
const LEAD = "#/lead"
const SETTINGS = "#/settings"
const USAGE = "#/usage"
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

// #/space/<id>, or #/space/<id>/<page> for a page opened full screen on a phone. An unknown page opens the space.
function parseSpace(rest: string): Route {
  const [first, page, ...more] = rest.split("/")
  const id = decode(first)
  if (id === null) return { view: "none" }
  return more.length === 0 && isSpacePage(page) ? { view: "space", id, page } : { view: "space", id }
}

// An old Today, Brief or Board address, rewritten to Lead's own.
export function isOldHomeHash(hash: string): boolean {
  return hash === TODAY || hash === OLD_BRIEF || hash === OLD_BOARD
}

export function parseHash(hash: string): Route {
  if (hash === ACTIVITY) return { view: "activity" }
  if (hash === SPACES) return { view: "spaces" }
  if (hash === SPACES_ALL) return { view: "spaces", all: true }
  if (hash === SETTINGS) return { view: "settings" }
  if (hash === USAGE) return { view: "usage" }
  if (hash === LEAD || isOldHomeHash(hash)) return { view: "lead" }
  if (hash.startsWith(ACTIVITY_PREFIX)) return parseActivity(hash.slice(ACTIVITY_PREFIX.length))
  if (hash.startsWith(SPACE_PREFIX)) {
    return parseSpace(hash.slice(SPACE_PREFIX.length))
  }
  return { view: "none" }
}

export function hashFor(route: Route): string {
  if (route.view === "activity") {
    return route.item ? `${ACTIVITY_PREFIX}${encodeURIComponent(route.item.spaceId)}/${encodeURIComponent(route.item.messageId)}` : ACTIVITY
  }
  if (route.view === "space") return SPACE_PREFIX + encodeURIComponent(route.id) + (route.page === undefined ? "" : `/${route.page}`)
  if (route.view === "spaces") return route.all ? SPACES_ALL : SPACES
  if (route.view === "lead") return LEAD
  if (route.view === "settings") return SETTINGS
  if (route.view === "usage") return USAGE
  return ""
}

// The Activity page: #/activity without an item. An item's address opens its message instead.
export function isActivityPage(route: Route): boolean {
  return route.view === "activity" && route.item === undefined
}

export function routeKey(route: Route): string {
  return hashFor(route)
}

// Phones move in levels (historyLevels.ts); wider windows just change the address.
function onPhone(): boolean {
  return layoutMode(window.innerWidth) === "compact"
}

// Replaces the address without a new history entry, so Back skips a redirect.
export function replaceRoute(next: Route): void {
  if (onPhone()) return phoneHistory().go(next, true)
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
    if (onPhone()) return phoneHistory().go(next)
    // An open sheet (a tablet's message menu) gives its entry back first.
    phoneHistory().settled(() => {
      window.location.hash = hashFor(next)
    })
  }, [])
  return [route, navigate]
}

// The Spaces tab shows the shell; only #/spaces/all shows the plain list.
export function isSpacesList(route: Route): boolean {
  return route.view === "spaces" && route.all === true
}

export function isSpacesShell(route: Route): boolean {
  return route.view === "spaces" && route.all !== true
}
