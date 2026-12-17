import type { Space } from "../../src/shared/types.js"
import type { LayoutMode, ListKind } from "./layout.js"
import type { Route } from "./route.js"
import type { Section } from "./shortcuts.js"

export type ShellTab = "spaces" | "lead"

// section: the tabs that are sections with a list of their own.
export const SHELL_TABS: ReadonlyArray<{ tab: ShellTab; label: string; section: Section | null }> = [
  { tab: "lead", label: "Lead", section: null },
  { tab: "spaces", label: "Spaces", section: "home" },
]

// The bottom bar shows icons only, so its name is always spoken; the top bar's words name it unless a dot adds to it.
export function tabName(label: string, badge: { label: string } | null, place: "top" | "bottom"): string | undefined {
  if (badge !== null) return `${label}, ${badge.label}`
  return place === "bottom" ? label : undefined
}

// Alt+Left/Right: the neighbouring tab, or null at either end (the key is still ours, so the browser does not go back or forward).
export function neighbourTab(current: ShellTab, step: 1 | -1): ShellTab | null {
  const index = SHELL_TABS.findIndex(({ tab }) => tab === current)
  return SHELL_TABS[index + step]?.tab ?? null
}

// The app opens on Lead, the home page; Activity is a page pinned in the spaces list.
export function tabOf(route: Route): ShellTab {
  return route.view === "space" || route.view === "spaces" || route.view === "activity" ? "spaces" : "lead"
}

// The list beside the main area; collapsing only applies where the list is not folded already.
export function shellList(input: { tab: ShellTab; mode: LayoutMode; collapsed: boolean }): ListKind | null {
  const { tab, mode, collapsed } = input
  if (tab !== "spaces") return null
  return mode === "wide" && collapsed ? null : "spaces"
}

export function ringDash(fill: number, radius: number): { dash: number; gap: number } {
  const circle = 2 * Math.PI * radius
  const share = Number.isFinite(fill) ? Math.min(1, Math.max(0, fill)) : 0
  const dash = share * circle
  return { dash, gap: circle - dash }
}

const COLLAPSED_KEY = "got6:spacesCollapsed"

export function readSpacesCollapsed(): boolean {
  try {
    return window.localStorage.getItem(COLLAPSED_KEY) === "1"
  } catch {
    return false
  }
}

export function writeSpacesCollapsed(collapsed: boolean): void {
  try {
    window.localStorage.setItem(COLLAPSED_KEY, collapsed ? "1" : "0")
  } catch {
    // Not kept; the list just opens again next time.
  }
}
