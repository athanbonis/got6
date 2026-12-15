import { nameTries, foundKey, type FoundProject } from "../../src/shared/foundProjects.js"
import { DEFAULT_PERMISSION_MODE } from "../../src/shared/permissionMode.js"
import type { CreateSpaceResult } from "./api.js"
import { createNewSpace, type NewSpaceDeps, type OutsideFolder, type ResumeOutcome } from "./newSpace.js"

// Setup's "Your projects": the ticked projects made into spaces one at a time, each once. A repo is cloned into Got6's
// folder (or its clone reused) the same way as the New space dialog; a folder with no GitHub repo becomes a plain space.
// A row with its resume box ticked, or one the owner added by hand, becomes a space on its own folder instead (the tick
// approves it), and a ticked session is resumed in it with one start.

export type ImportStatus = "waiting" | "cloning" | "creating" | "done" | "failed"

export interface ImportRow {
  key: string
  name: string
  repo: string | null
  status: ImportStatus
  // Why it failed, in plain words.
  error: string | null
  // Set when the space is made on the folder itself, with the session to resume in it, if any.
  outside: OutsideFolder | null
  // What came of the resume, once the space exists.
  resumed: ResumeOutcome
}

// What the owner chose per row, by key: who resumes (the box shows only for a row with a session; on at first) and which rows
// were typed in by hand.
export interface ImportChoices {
  names?: ReadonlyMap<string, string>
  resumeOff?: ReadonlySet<string>
  typed?: ReadonlySet<string>
}

// Whether a row's resume box is on.
export function resumeOn(project: FoundProject, resumeOff: ReadonlySet<string>): boolean {
  return project.session !== undefined && !resumeOff.has(foundKey(project))
}

// A row made on its own folder: its resume box is on, or the owner typed the folder in. Otherwise it is cloned or plain.
export function makesOutside(project: FoundProject, choices: ImportChoices): boolean {
  return resumeOn(project, choices.resumeOff ?? new Set()) || choices.typed?.has(foundKey(project)) === true
}

export function importRows(projects: readonly FoundProject[], choices: ImportChoices = {}): ImportRow[] {
  return projects.map((project) => {
    const key = foundKey(project)
    const outside = makesOutside(project, choices) ? { folder: project.folder, session: resumeOn(project, choices.resumeOff ?? new Set()) ? (project.session ?? null) : null } : null
    return { key, name: (choices.names?.get(key) ?? project.name).trim(), repo: project.repo, status: "waiting", error: null, outside, resumed: null }
  })
}

// A taken name gets -2 to -5 before it counts as a failure; other errors stop at once.
export function withFreeName(create: NewSpaceDeps["create"]): NewSpaceDeps["create"] {
  return async (name, folder, grant, approve) => {
    let last: CreateSpaceResult = { ok: false, error: "name_taken" }
    for (const tried of nameTries(name)) {
      last = await create(tried, folder, grant, approve)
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
  const result = await createNewSpace({ ok: true, name: row.name, emoji: "", repo: row.repo, ...(row.outside === null ? {} : { outside: row.outside }) }, DEFAULT_PERMISSION_MODE, { ...deps, create: withFreeName(deps.create) }, (phase) => set({ status: phase, error: null })).catch(
    () => ({ ok: false as const, error: "Something went wrong. Check the board before trying again." }),
  )
  return result.ok ? set({ status: "done", error: null, resumed: result.resumed }) : set({ status: "failed", error: result.error })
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
      if (row.resumed === "started") return "space made, session resumed"
      if (row.resumed !== null) return `space made, session not resumed: ${row.resumed.failed}`
      return row.outside !== null ? "space made on your folder" : row.repo === null ? "plain space made" : "space made"
    case "failed":
      return row.error ?? "failed"
  }
}
