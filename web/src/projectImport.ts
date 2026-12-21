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
  // A create whose answer was lost: the name asked for and the spaces there before. A retry looks for that space first.
  lost?: LostCreate
}

export interface LostCreate {
  name: string
  before: string[]
}

export interface SpaceRef {
  id: string
  label: string
}

export interface ImportDeps extends NewSpaceDeps {
  // Every space now; null when Got6 could not be asked.
  spaces: () => Promise<SpaceRef[] | null>
}

// What the owner chose per row, by key: names and who resumes (the box shows only for a row with a session; on at first).
export interface ImportChoices {
  names?: ReadonlyMap<string, string>
  resumeOff?: ReadonlySet<string>
}

// Whether a row's resume box is on.
export function resumeOn(project: FoundProject, resumeOff: ReadonlySet<string>): boolean {
  return project.session !== undefined && !resumeOff.has(foundKey(project))
}

// A row made on its own folder: only when its resume box is on, typed in or found. Otherwise it is cloned or plain.
export function makesOutside(project: FoundProject, choices: ImportChoices): boolean {
  return resumeOn(project, choices.resumeOff ?? new Set())
}

export function importRows(projects: readonly FoundProject[], choices: ImportChoices = {}): ImportRow[] {
  return projects.map((project) => {
    const key = foundKey(project)
    const outside = makesOutside(project, choices) ? { folder: project.folder, session: resumeOn(project, choices.resumeOff ?? new Set()) ? (project.session ?? null) : null } : null
    return { key, name: (choices.names?.get(key) ?? project.name).trim(), repo: project.repo, status: "waiting", error: null, outside, resumed: null }
  })
}

const NO_ANSWER: CreateSpaceResult = { ok: false, error: "network" }

// A taken name gets -2 to -5 before it counts as a failure; other errors stop at once. When the answer is lost the space
// may still be there, so that is noted, and the next try takes the space it finds instead of making a second one.
export function createOnce(deps: Pick<ImportDeps, "create" | "spaces">, lost: LostCreate | undefined, onLost: (lost: LostCreate | undefined) => void): NewSpaceDeps["create"] {
  return async (name, folder, grant, approve) => {
    const now = await deps.spaces()
    if (now === null) return NO_ANSWER
    if (lost !== undefined) {
      const { before, name: asked } = lost
      const made = now.find((space) => space.label === asked && !before.includes(space.id))
      if (made !== undefined) {
        onLost(undefined)
        return { ok: true, workspaceId: made.id }
      }
    }
    let last: CreateSpaceResult = { ok: false, error: "name_taken" }
    for (const tried of nameTries(name)) {
      last = await deps.create(tried, folder, grant, approve).catch(() => NO_ANSWER)
      if (last.ok) {
        onLost(undefined)
        return last
      }
      if (last.error === "network" || last.error === "unknown") onLost({ name: tried, before: now.map((space) => space.id) })
      if (last.error !== "name_taken") return last
    }
    return last
  }
}

// One row; reports each change. Never throws.
export async function importOne(row: ImportRow, deps: ImportDeps, report: (row: ImportRow) => void): Promise<ImportRow> {
  const set = (patch: Partial<ImportRow>): ImportRow => {
    row = { ...row, ...patch }
    report(row)
    return row
  }
  const create = createOnce(deps, row.lost, (lost) => {
    row = { ...row, lost }
  })
  const result = await createNewSpace({ ok: true, name: row.name, emoji: "", repo: row.repo, ...(row.outside === null ? {} : { outside: row.outside }) }, DEFAULT_PERMISSION_MODE, { ...deps, create }, (phase) => set({ status: phase, error: null })).catch(
    () => ({ ok: false as const, error: "Something went wrong. Check the board before trying again." }),
  )
  return result.ok ? set({ status: "done", error: null, resumed: result.resumed }) : set({ status: "failed", error: result.error })
}

// In order, one at a time, so two clones never race for one folder.
export async function importAll(rows: readonly ImportRow[], deps: ImportDeps, report: (row: ImportRow) => void): Promise<ImportRow[]> {
  const out: ImportRow[] = []
  for (const row of rows) out.push(row.status === "waiting" ? await importOne(row, deps, report) : row)
  return out
}

// The line above the rows: only what is made counts as on the Lead page.
export function importLine(rows: readonly ImportRow[]): string {
  if (rows.some((row) => row.status !== "done" && row.status !== "failed")) return "You can go on. Each project shows on the Lead page when it is made."
  const failed = rows.filter((row) => row.status === "failed").length
  if (failed === 0) return rows.length === 1 ? "Your project is on the Lead page." : "Your projects are on the Lead page."
  if (failed === rows.length) return failed === 1 ? "It failed. Retry it here." : "All of them failed. Retry them here."
  return `${rows.length - failed} of ${rows.length} made, on the Lead page. ${failed} failed: retry ${failed === 1 ? "it" : "them"} here.`
}

export function importText(row: ImportRow): string {
  switch (row.status) {
    case "waiting":
      return "waiting"
    case "cloning":
      return "cloning…"
    case "creating":
      return "making the project…"
    case "done":
      if (row.resumed === "started") return "made, session resumed"
      if (row.resumed !== null) return `made, session not resumed: ${row.resumed.failed}`
      return row.outside !== null ? "made on your folder" : row.repo === null ? "empty project made" : "made"
    case "failed":
      return row.error ?? "failed"
  }
}
