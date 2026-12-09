import type { Message } from "../../src/shared/types.js"
import { isUnreadRow } from "./derive.js"

export const ACTIVITY_FILTERS = ["all", "unread", "read"] as const
export type ActivityFilter = (typeof ACTIVITY_FILTERS)[number]

export const ACTIVITY_FILTER_LABELS: Record<ActivityFilter, string> = { all: "All", unread: "Unread", read: "Read" }

const EMPTY_TEXT: Record<ActivityFilter, string> = { all: "Nothing here yet", unread: "Nothing unread", read: "Nothing read yet" }

const STORAGE_KEY = "got6:activityFilter"

export function isActivityFilter(value: unknown): value is ActivityFilter {
  return ACTIVITY_FILTERS.some((filter) => filter === value)
}

// keepId stays listed so the row just opened does not vanish when its space becomes read.
export function filterActivity(items: Message[], filter: ActivityFilter, lastSeen: ReadonlyMap<string, string>, keepId: string | null = null): Message[] {
  if (filter === "all") return items
  const wantUnread = filter === "unread"
  return items.filter((item) => item.id === keepId || isUnreadRow(item, lastSeen) === wantUnread)
}

export function emptyFilterText(filter: ActivityFilter): string {
  return EMPTY_TEXT[filter]
}

// Arrow keys move along the radiogroup and wrap.
export function nextFilter(current: ActivityFilter, step: 1 | -1): ActivityFilter {
  const index = ACTIVITY_FILTERS.indexOf(current)
  return ACTIVITY_FILTERS[(index + step + ACTIVITY_FILTERS.length) % ACTIVITY_FILTERS.length]
}

// Mark all read: each space is seen up to its newest message, never moved back.
export function seenUpdatesForAll(items: Message[], lastSeen: ReadonlyMap<string, string>): Record<string, string> {
  const updates: Record<string, string> = {}
  for (const item of items) {
    const seen = updates[item.workspaceId] ?? lastSeen.get(item.workspaceId)
    if (seen === undefined || item.at > seen) updates[item.workspaceId] = item.at
  }
  return updates
}

// Remembered per browser session; blocked storage falls back to All.
export function readActivityFilter(): ActivityFilter {
  try {
    const stored = window.sessionStorage.getItem(STORAGE_KEY)
    return isActivityFilter(stored) ? stored : "all"
  } catch {
    return "all"
  }
}

export function writeActivityFilter(filter: ActivityFilter): void {
  try {
    window.sessionStorage.setItem(STORAGE_KEY, filter)
  } catch {
    // Not remembered; the choice still holds for this page.
  }
}
