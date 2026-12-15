import { isRecord } from "../../src/shared/guards.js"

export type SpaceTab = "messages" | "about" | "settings" | "links" | "progress"

export interface ChosenTab {
  spaceId: string
  tab: SpaceTab
}

export const SPACE_TABS: readonly { id: SpaceTab; label: string; icon: "messages" | "details" | "sliders" | "links" | "steps" }[] = [
  { id: "messages", label: "Messages", icon: "messages" },
  { id: "about", label: "About", icon: "details" },
  { id: "settings", label: "Settings", icon: "sliders" },
  { id: "links", label: "Links", icon: "links" },
  { id: "progress", label: "Progress", icon: "steps" },
]

const STORAGE_KEY = "got6.spaceTab"

function isSpaceTab(value: unknown): value is SpaceTab {
  return SPACE_TABS.some((tab) => tab.id === value)
}

export function tabFor(chosen: ChosenTab | null, spaceId: string): SpaceTab {
  return chosen?.spaceId === spaceId ? chosen.tab : "messages"
}

export function tabOnSpace(chosen: ChosenTab | null, spaceId: string): ChosenTab {
  return { spaceId, tab: tabFor(chosen, spaceId) }
}

export function parseStoredTab(raw: string | null): ChosenTab | null {
  if (raw === null) return null
  let value: unknown
  try {
    value = JSON.parse(raw)
  } catch {
    return null
  }
  if (!isRecord(value)) return null
  const { spaceId, tab } = value
  return typeof spaceId === "string" && isSpaceTab(tab) ? { spaceId, tab } : null
}

export function tabKeyIndex(key: string, index: number, count: number): number | null {
  switch (key) {
    case "ArrowRight":
      return (index + 1) % count
    case "ArrowLeft":
      return (index - 1 + count) % count
    case "Home":
      return 0
    case "End":
      return count - 1
    default:
      return null
  }
}

// Session storage, so a reload keeps the tab but a new window starts on Messages. Storage can be blocked.
export function readChosenTab(): ChosenTab | null {
  try {
    return parseStoredTab(window.sessionStorage.getItem(STORAGE_KEY))
  } catch {
    return null
  }
}

export function saveChosenTab(chosen: ChosenTab): void {
  try {
    window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify(chosen))
  } catch {
    // Not remembered this time.
  }
}
