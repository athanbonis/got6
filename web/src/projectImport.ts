import { nameTries, foundKey, type FoundProject } from "../../src/shared/foundProjects.js"
import { DEFAULT_PERMISSION_MODE } from "../../src/shared/permissionMode.js"
import type { CreateSpaceResult } from "./api.js"
import { createNewSpace, type NewSpaceDeps } from "./newSpace.js"

// Setup's "Your projects": the ticked projects made into spaces one at a time, each once. A repo is cloned into Got6's
// folder (or its clone reused) the same way as the New space dialog; a folder with no GitHub repo becomes a plain space.

export type ImportStatus = "waiting" | "cloning" | "creating" | "done" | "failed"

export interface ImportRow {
  key: string
  name: string
  repo: string | null
  status: ImportStatus
  // Why it failed, in plain words.
  error: string | null
  // A session to resume in the new space; not used yet, so the row can carry one later without a new shape.
  session?: string
}

// names: a name the owner typed for a row, by its key.
export function importRows(projects: readonly FoundProject[], names: ReadonlyMap<string, string> = new Map()): ImportRow[] {
  return projects.map((project) => ({ key: foundKey(project), name: (names.get(foundKey(project)) ?? project.name).trim(), repo: project.repo, status: "waiting", error: null }))
}

// A taken name gets -2 to -5 before it counts as a failure; other errors stop at once.
export function withFreeName(create: NewSpaceDeps["create"]): NewSpaceDeps["create"] {
  return async (name, folder) => {
    let last: CreateSpaceResult = { ok: false, error: "name_taken" }
    for (const tried of nameTries(name)) {
      last = await create(tried, folder)
      if (last.ok || last.error !== "name_taken") return last
    }
    return last
  }
}

// One row; reports each change. Never throws.
export async function importOne(row: ImportRow, deps: NewSpaceDeps, report: (row: ImportRow) => void): Promise<ImportRow> {
  const set = (patch: Partial<ImportRow>): ImportRow => {
    row = { ...row, ...patch }
    report(row)
    return row
  }
  const result = await createNewSpace({ ok: true, name: row.name, emoji: "", repo: row.repo }, DEFAULT_PERMISSION_MODE, { ...deps, create: withFreeName(deps.create) }, (phase) => set({ status: phase, error: null })).catch(
    () => ({ ok: false as const, error: "Something went wrong. Check the board before trying again." }),
  )
  return result.ok ? set({ status: "done", error: null }) : set({ status: "failed", error: result.error })
}

// In order, one at a time, so two clones never race for one folder.
export async function importAll(rows: readonly ImportRow[], deps: NewSpaceDeps, report: (row: ImportRow) => void): Promise<ImportRow[]> {
  const out: ImportRow[] = []
  for (const row of rows) out.push(row.status === "waiting" ? await importOne(row, deps, report) : row)
  return out
}

export function importText(row: ImportRow): string {
  switch (row.status) {
    case "waiting":
      return "waiting"
    case "cloning":
      return `cloning ${row.repo ?? ""}…`
    case "creating":
      return "making the space…"
    case "done":
      return row.repo === null ? "plain space made" : "space made"
    case "failed":
      return row.error ?? "failed"
  }
}
