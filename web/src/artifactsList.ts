import { isRecord } from "../../src/shared/guards.js"

export interface DesignPageItem {
  name: string
  path: string
  at: number
}

// The server's list, keeping only well-formed items; null when the answer is not the expected shape.
export function designPagesFrom(body: unknown): DesignPageItem[] | null {
  if (!isRecord(body) || !Array.isArray(body.pages)) return null
  return body.pages.flatMap((page): DesignPageItem[] => (isRecord(page) && typeof page.name === "string" && typeof page.path === "string" && typeof page.at === "number" ? [{ name: page.name, path: page.path, at: page.at }] : []))
}

export type ArtifactsState = { kind: "loading" } | { kind: "failed" } | { kind: "ready"; pages: readonly DesignPageItem[] }

// The line above the chips, as in the mockup.
export function artifactsHeading(state: ArtifactsState): string {
  if (state.kind === "loading") return "Looking for design pages…"
  if (state.kind === "failed") return "Could not read the design pages. Try again."
  if (state.pages.length === 0) return "No design pages in this project yet."
  return state.pages.length === 1 ? "Design pages in this project (1):" : `Design pages in this project (${state.pages.length} newest):`
}
