// Desktop only: the projects rail at the right of the Lead page (ProjectsRail.tsx).
// Phones keep the spaces drawer and show no rail.
export const WIDE_QUERY = "(min-width: 900px)"

const RAIL_KEY = "got6:leadRail"

type RailStore = Pick<Storage, "getItem" | "setItem">

// Open unless this device folded it.
export function readRailFolded(store: RailStore | null): boolean {
  try {
    return store?.getItem(RAIL_KEY) === "folded"
  } catch {
    return false
  }
}

export function writeRailFolded(store: RailStore | null, folded: boolean): void {
  try {
    store?.setItem(RAIL_KEY, folded ? "folded" : "open")
  } catch {
    // Not kept; the rail opens next time.
  }
}

// The fold button's label and tooltip; folded, the same button is the way back.
export function railFoldLabel(folded: boolean): string {
  return folded ? "Show projects" : "Hide projects"
}

// The rail shows on every wide window, with no project too: wide windows have no menu button, so the rail holds New space and Scheduled.
export function railShown(wide: boolean): boolean {
  return wide
}

// The rail's projects under the owner's space groups, in group order; ungrouped ones follow with no heading.
// Each part keeps the lines' own order (needs first). A collapsed group lists none.
export function railSections<T extends { id: string }, G extends { spaceIds: readonly string[]; collapsed: boolean }>(lines: readonly T[], groups: readonly G[]): { groups: { group: G; lines: T[] }[]; ungrouped: T[] } {
  const grouped = new Set(groups.flatMap((group) => group.spaceIds))
  return {
    groups: groups.map((group) => ({ group, lines: group.collapsed ? [] : lines.filter((line) => group.spaceIds.includes(line.id)) })),
    ungrouped: lines.filter((line) => !grouped.has(line.id)),
  }
}
