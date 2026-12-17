import { SOURCE_ORDER, type SourceId } from "../../src/shared/foundProjects.js"
import type { SourceStates } from "../../src/shared/foundSnapshot.js"

// "Your projects": one short status per source, as the search goes. A source that is not installed is left out, except
// herdr, which the step is mostly about; Orca installed but not answering is told by its own note.
export interface StatusRow {
  id: SourceId
  name: string
  text: string
  // herdr not running: the owner starts it, then presses Retry.
  retry: boolean
  searching: boolean
}

const NAMES: Record<SourceId, string> = { herdr: "herdr", orca: "Orca", tmux: "tmux", git: "Git folders", history: "Agent history" }

// looking: false means the search is over, so a source that never answered (a broken stream) shows nothing.
export function statusRows(sources: SourceStates, looking: boolean): StatusRow[] {
  const rows: StatusRow[] = []
  for (const id of SOURCE_ORDER) {
    const name = NAMES[id]
    const state = sources[id]
    if (state.kind === "not_installed" && id !== "herdr") continue
    if (state.kind === "searching" && !looking) continue
    if (state.kind === "not_running" && id === "orca") continue
    const text =
      state.kind === "searching"
        ? "Searching…"
        : state.kind === "found"
          ? state.count === 0
            ? "Nothing found"
            : `Found ${state.count}`
          : state.kind === "not_running"
            ? id === "herdr"
              ? "herdr is installed but not running. Start it, then"
              : "Not running"
            : "Not installed"
    rows.push({ id, name, text, retry: state.kind === "not_running" && id === "herdr", searching: state.kind === "searching" })
  }
  return rows
}
