import { isVisualView, minutesText, type VisualView } from "../../src/shared/visualHold.js"

// How the visual check shows on a page chip: a held page says why and opens only on "Open anyway"; a passing one gets a small badge.
export type VisualChip =
  | { kind: "none" }
  | { kind: "held"; line: string; detail: string }
  | { kind: "badge"; line: string }

export function visualViewFrom(body: unknown): VisualView | null {
  return isVisualView(body) ? body : null
}

// Each check's code in plain words, for the held chip.
const PLAIN: Record<string, string> = {
  "tap-target": "buttons too small to tap",
  "h-overflow": "wider than the screen",
  "element-overflow": "wider than the screen",
  overlap: "text overlaps",
  contrast: "text too faint to read",
}

// Why a page is held, in plain words: the first two kinds of problem, with the view when only one view has it
// ("text overlaps on a phone"). An issue line is "code: view: message @where" (see shared/visualHold.ts).
export function heldReason(issues: readonly string[], errors: number): string {
  const views = new Map<string, Set<string>>()
  for (const line of issues) {
    const [code = "", rest = ""] = line.split(/:\s(.*)/s)
    const words = PLAIN[code] ?? code.replace(/-/g, " ")
    const view = /^(phone|desktop):/.exec(rest)?.[1] ?? "all"
    views.set(words, (views.get(words) ?? new Set()).add(view))
  }
  const shown = [...views].slice(0, 2)
  if (shown.length === 0) return `${errors} issue${errors === 1 ? "" : "s"}`
  const where = (seen: Set<string>): string => (seen.size !== 1 ? "" : seen.has("phone") ? " on a phone" : seen.has("desktop") ? " on desktop" : "")
  // The same single view for all: named once, at the end.
  const one = new Set(shown.map(([, seen]) => where(seen)))
  if (one.size === 1) return `${shown.map(([words]) => words).join(", ")}${where(shown[0]?.[1] ?? new Set())}`
  return shown.map(([words, seen]) => `${words}${where(seen)}`).join(", ")
}

export function visualChipOf(view: VisualView | null): VisualChip {
  if (view === null || view.status === "none") return { kind: "none" }
  if (view.status === "held") return { kind: "held", line: `Held: ${heldReason(view.issues, view.errors)}${view.fixing ? " · being fixed" : ""}`, detail: view.issues.join("\n") }
  if (view.status === "checking") return { kind: "held", line: "Checking again…", detail: "" }
  if (view.status === "not_checked") return { kind: "badge", line: "Not checked" }
  return { kind: "badge", line: `Checked · ${minutesText(view.readMinutes)}` }
}

// Looked at again while the agent is fixing or a check runs; otherwise the answer stands.
export const VISUAL_POLL_MS = 4000
export const keepPolling = (view: VisualView | null): boolean => view !== null && (view.status === "checking" || (view.status === "held" && view.fixing))
