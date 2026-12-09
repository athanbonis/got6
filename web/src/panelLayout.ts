import type { PanelGroup, PanelItem, PanelView } from "../../src/shared/extensions.js"
import type { PanelCount } from "../../src/shared/panelFields.js"

// Extensions (beta): how a richer panel is laid out. Pure, so the components stay thin.

type OkView = Extract<PanelView, { ok: true }>

// list: as before (no emphasis); cards: high; rows: normal and low.
export type GroupLayout = { look: "list" | "cards" | "rows"; folded: boolean }

// Low is always folded; any group folds when it has more items than its fold.
export function groupLayout(group: PanelGroup | null, items: readonly PanelItem[]): GroupLayout {
  if (group === null || group.emphasis === undefined) return { look: "list", folded: false }
  const folded = group.emphasis === "low" || (group.fold !== undefined && items.length > group.fold)
  return { look: group.emphasis === "high" ? "cards" : "rows", folded }
}

// What a group counts: its items and the ones left out.
export const groupCount = (group: PanelGroup, items: readonly PanelItem[]): number => items.filter((item) => item.group === group.id).length + (group.more ?? 0)

// The extension's own counts when it gave them; else, for a panel with emphasis, one per group that has something.
export function panelCounts(view: OkView): PanelCount[] {
  if (view.counts !== undefined) return view.counts
  if (!view.groups.some((group) => group.emphasis !== undefined)) return []
  return view.groups
    .map((group) => ({ n: groupCount(group, view.items), text: group.count ?? group.title, high: group.emphasis === "high", group: group.id }))
    .filter((entry) => entry.n > 0)
}

// "Start here": the first item of the first high group.
export function startHere(view: OkView): PanelItem | null {
  const high = view.groups.find((group) => group.emphasis === "high")
  return high === undefined ? null : (view.items.find((item) => item.group === high.id) ?? null)
}

// The element id of a group's head, so a count can jump there.
export const groupHeadId = (extension: string, panel: string, group: string): string => `today-ext-${extension}-${panel}-${group}`
