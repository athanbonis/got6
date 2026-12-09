import type { PanelEntry, PanelItem, PanelView } from "../../src/shared/extensions.js"
import { panelCounts } from "./panelLayout.js"

// Extensions (beta): what the Panels button and the drawer tabs say. Pure, so the components stay thin.

// needs: something needs the owner (red); look: something to look at (amber); quiet: nothing.
export type AttentionLevel = "needs" | "look" | "quiet"
export interface PanelAttention {
  level: AttentionLevel
  n: number
}

const QUIET: PanelAttention = { level: "quiet", n: 0 }
const sum = (values: readonly number[]): number => values.reduce((total, value) => total + value, 0)

// From the counts the panel already sends: high counts need the owner; other counts are to look at, except
// those of a low (done) group. A panel without counts or emphasis: everything it lists is to look at.
// A panel that failed or needs setup is quiet; it says why when opened.
export function panelAttention(view: PanelView): PanelAttention {
  if (!view.ok) return QUIET
  const counts = panelCounts(view)
  const hasShape = counts.length > 0 || view.groups.some((group) => group.emphasis !== undefined)
  if (hasShape) {
    const needs = sum(counts.filter((count) => count.high).map((count) => count.n))
    if (needs > 0) return { level: "needs", n: needs }
    const low = new Set(view.groups.filter((group) => group.emphasis === "low").map((group) => group.id))
    const look = sum(counts.filter((count) => !count.high && (count.group === null || !low.has(count.group))).map((count) => count.n))
    return look > 0 ? { level: "look", n: look } : QUIET
  }
  // An item that only offers a button (the brief's "Run brief") is not news.
  const offers = (item: PanelItem): boolean => item.link === null && item.chips.length === 0 && item.actions.length > 0
  const listed = view.items.filter((item) => !offers(item)).length + sum(view.groups.map((group) => group.more ?? 0))
  return listed > 0 ? { level: "look", n: listed } : QUIET
}

export const panelKey = (panel: Pick<PanelEntry, "extension" | "id">): string => `${panel.extension}/${panel.id}`

export interface PanelTab {
  key: string
  title: string
  attention: PanelAttention
}

export const panelTabs = (panels: readonly PanelEntry[]): PanelTab[] => panels.map((panel) => ({ key: panelKey(panel), title: panel.title, attention: panelAttention(panel.view) }))

// The button's tooltip: each panel and its count ("PRs 2 · Brief 4 · Health 0").
export const panelsTip = (tabs: readonly PanelTab[]): string => tabs.map((tab) => `${tab.title} ${tab.attention.n}`).join(" · ")

// The saved tab while it still exists; else the first.
export function pickTab(tabs: readonly PanelTab[], saved: string | null): string | null {
  if (saved !== null && tabs.some((tab) => tab.key === saved)) return saved
  return tabs[0]?.key ?? null
}

const TAB_KEY = "got6:panelsTab"
type TabStore = Pick<Storage, "getItem" | "setItem">

export function readPanelsTab(store: TabStore | null): string | null {
  try {
    return store?.getItem(TAB_KEY) ?? null
  } catch {
    return null
  }
}

export function writePanelsTab(store: TabStore | null, key: string): void {
  try {
    store?.setItem(TAB_KEY, key)
  } catch {
    // Not kept; the first tab opens next time.
  }
}
