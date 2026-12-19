import type { ActionIconName } from "./actionIcons.js"
import { SPACE_TABS, type SpaceTab } from "./spaceTabs.js"

// Phones: everything of a space but its chat opens full screen, with its own address.
export type SpacePage = Exclude<SpaceTab, "messages">

export interface SpacePageEntry {
  id: SpacePage
  label: string
  icon: ActionIconName
}

// The tabs of a wide window, so a new tab shows up here too.
const TAB_PAGES: readonly SpacePageEntry[] = SPACE_TABS.flatMap((tab) => (tab.id === "messages" ? [] : [{ id: tab.id, label: tab.label, icon: tab.icon }]))

export function isSpacePage(value: unknown): value is SpacePage {
  return TAB_PAGES.some((page) => page.id === value)
}

// Every space has the same pages.
export function pagesOf(_space: { leadDesk?: boolean }): readonly SpacePageEntry[] {
  return TAB_PAGES
}

// The page a space shows; one it does not have is the chat.
export function pageFor(page: SpacePage | undefined, space: { leadDesk?: boolean }): SpacePageEntry | null {
  return pagesOf(space).find((entry) => entry.id === page) ?? null
}

// The tab under a page, as a wide window shows it.
export function tabOfPage(page: SpacePage | undefined): SpaceTab {
  return page ?? "messages"
}
