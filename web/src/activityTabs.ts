import type { ActivityMode } from "./liveGraphPref.js"

// The Activity page's tabs, in order. Live is left out where there is no graph.
export const ACTIVITY_TABS: ReadonlyArray<readonly [ActivityMode, string]> = [
  ["live", "Live"],
  ["list", "List"],
  ["usage", "Usage"],
  ["jobs", "Jobs"],
]

// What a tab says to a screen reader: the Jobs tab also counts missed runs, which its dot shows.
export function tabName(mode: ActivityMode, label: string, missed: number): string {
  if (mode !== "jobs" || missed === 0) return label
  return `${label}, ${missed} missed ${missed === 1 ? "run" : "runs"}`
}
