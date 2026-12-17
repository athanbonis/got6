import { isVisualView, minutesText, type VisualView } from "../../src/shared/visualHold.js"

// How the visual check shows on a page chip: a held page is not a link; a passing one gets a small badge.
export type VisualChip =
  | { kind: "none" }
  | { kind: "held"; line: string; detail: string }
  | { kind: "badge"; line: string }

export function visualViewFrom(body: unknown): VisualView | null {
  return isVisualView(body) ? body : null
}

export function visualChipOf(view: VisualView | null): VisualChip {
  if (view === null || view.status === "none") return { kind: "none" }
  if (view.status === "held") return { kind: "held", line: `Held: ${view.errors} issue${view.errors === 1 ? "" : "s"}${view.fixing ? " · fixing" : ""}`, detail: view.issues.join("\n") }
  if (view.status === "checking") return { kind: "held", line: "Checking again…", detail: "" }
  if (view.status === "not_checked") return { kind: "badge", line: "Not checked" }
  return { kind: "badge", line: `Checked · ${minutesText(view.readMinutes)}` }
}

// Looked at again while the agent is fixing or a check runs; otherwise the answer stands.
export const VISUAL_POLL_MS = 4000
export const keepPolling = (view: VisualView | null): boolean => view !== null && (view.status === "checking" || (view.status === "held" && view.fixing))
