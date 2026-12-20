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

// The rail shows on wide windows, and only when there is a project to list.
export function railShown(wide: boolean, projects: number): boolean {
  return wide && projects > 0
}
