import { agoText, defaultTicked, foundKey, plural, splitRecent, type FoundProject, type SourceId } from "../../src/shared/foundProjects.js"
import { MAX_JOB_TEXT } from "../../src/shared/leadDesk.js"
import { checkSpaceName } from "../../src/shared/spaceName.js"
import type { FolderCheckError } from "./setupApi.js"

// What Setup's "Your projects" shows, as plain data: one line per project, a few first and the rest behind "Show more".

export const FIRST_ROWS = 5

// Rows in the order shown, in batches; each press on "Show more" adds the next one. Never an empty batch.
export interface RowBatch {
  rows: FoundProject[]
  // Not used in the last 14 days.
  older: boolean
}

export function rowBatches(added: readonly FoundProject[], found: readonly FoundProject[], now: number): RowBatch[] {
  const mine = new Set(added.map(foundKey))
  const { recent, older } = splitRecent(found.filter((project) => !mine.has(foundKey(project))), now)
  // Rows that already have a space offer nothing, so they go last.
  const open = [...recent.filter((project) => project.state !== "has_space"), ...recent.filter((project) => project.state === "has_space")]
  const first = open.length > 0 ? open : older
  const batches = [
    { rows: [...added, ...first.slice(0, FIRST_ROWS)], older: open.length === 0 },
    { rows: first.slice(FIRST_ROWS), older: open.length === 0 },
    { rows: open.length > 0 ? older : [], older: true },
  ]
  return batches.filter((batch) => batch.rows.length > 0)
}

// The ticks after a look. Only rows on screen start ticked, and only once: a row the owner already saw keeps what they chose.
export function ticksAfterLook(ticked: ReadonlySet<string>, seen: ReadonlySet<string>, found: readonly FoundProject[], now: number): Set<string> {
  const first = rowBatches([], found, now)[0]?.rows ?? []
  return new Set([...ticked, ...[...defaultTicked(first, now)].filter((key) => !seen.has(key))])
}

// The heading when there are no rows. A note already says why and what to do (Orca did not answer), so then there is none.
export function emptyTitle(failed: boolean, notes: readonly string[]): string | null {
  if (failed) return "Could not look for your projects"
  return notes.length > 0 ? null : "Nothing to import yet"
}

export function moreLabel(next: RowBatch): string {
  return `Show ${next.rows.length} ${next.older ? "older" : "more"}`
}

// looking: projects may still turn up, so it can't offer to finish without them yet.
export function makeLabel(count: number, looking = false): string {
  if (count === 0 && looking) return "Looking…"
  return count === 0 ? "Finish" : `Make ${plural(count, "project")}`
}

// Names every row whose session resumes in the owner's own folder, since a folded row would hide that approval.
// Past three names it counts the rest.
export function resumeLine(names: readonly string[]): string | null {
  const [only] = names
  if (only === undefined) return null
  if (names.length === 1) return `${only} resumes its last session in your own folder.`
  const shown = names.length <= 3 ? names : [...names.slice(0, 3), `${names.length - 3} more`]
  return `${shown.slice(0, -1).join(", ")} and ${shown[shown.length - 1]} resume their last sessions in your own folders.`
}

const FOUND_IN: Record<SourceId, string> = { herdr: "herdr", orca: "Orca", tmux: "tmux", git: "Git folder", history: "Agent history" }

export interface RowFacts {
  source: string
  // After the source: the folder when the row does not show it, and what the source said.
  found: string[]
  // Worktrees or other clones of the same repo.
  fold: { label: string; count: number } | null
  lastSession: string | null
  // The resume box's words; null when there is no session to resume.
  resume: string | null
  // What the row makes, when that is not a fresh clone.
  makes: string | null
}

export function rowFacts(project: FoundProject, outside: boolean, now: number): RowFacts {
  const found = [...(project.repo === null ? [] : [project.folder]), ...project.chips.map((chip) => chip.split(" · ").join(", "))]
  if (project.source === "tmux") found.push(`active ${agoText(project.lastUsed, now)}`)
  if (project.source === "git") found.push(`last commit ${agoText(project.lastUsed, now)}`)
  const taken = project.state === "has_space"
  const agent = project.seen.find((seen) => seen.session !== undefined)?.agent
  return {
    source: FOUND_IN[project.source],
    found,
    fold: project.fold === null ? null : { label: project.fold.kind === "worktrees" ? "Worktrees" : "Other clones", count: project.fold.count },
    lastSession: project.seen.length === 0 ? null : project.seen.map((seen) => `${seen.agent}, ${agoText(seen.lastUsed, now)}`).join(" · "),
    resume: taken || project.session === undefined ? null : project.seen.length > 1 && agent !== undefined ? `Resume the ${agent} one` : "Resume it",
    makes: taken || outside ? null : project.repo === null ? "An empty project. No GitHub repo to clone; your folder stays as it is." : project.state === "cloned" ? "A project on the clone Got6 already has." : null,
  }
}

// Under a resume box that is on: making the space is the approval.
export function approvalText(project: FoundProject): string {
  return `Making this project approves using ${project.folder} where it is. Agents get their own worktrees, never your checkout.`
}

export const ADD_FOLDER_HELP = "A git folder on this computer."

export const FOLDER_CHECK_TEXT: Record<FolderCheckError, string> = {
  bad_folder: "Got6 could not find that folder.",
  folder_refused: "Got6 can't use that folder: it is your home folder, or one of Got6's own.",
  not_a_repo: "That folder is not a git repository, so Got6 can't use it.",
  network: "Could not reach Got6. Try again.",
}

// A folder the owner typed goes on top, once, by its key. One Setup found already keeps that row and only moves up.
export function withTyped(found: readonly FoundProject[], added: readonly FoundProject[], project: FoundProject): { added: FoundProject[]; key: string } {
  const key = foundKey(project)
  if (added.some((other) => foundKey(other) === key)) return { added: [...added], key }
  return { added: [found.find((other) => foundKey(other) === key) ?? project, ...added], key }
}

// A row's name field: the name to use, or why it can't be.
export function nameProblem(name: string): string | null {
  return checkSpaceName(name, []).ok ? null : "Use 1 to 40 letters, digits, spaces, dots, dashes or underscores, starting with a letter or digit."
}

// The lead's job for "Set me up from herdr": every herdr workspace found, with the name to use. The lead makes the spaces
// and asks only about the unclear ones. Cut at the job limit.
export function leadImportText(found: readonly FoundProject[], names: ReadonlyMap<string, string>): string {
  const rows = found.filter((project) => project.source === "herdr" && project.state !== "has_space")
  const head = `Set me up from herdr. Make a space for each of these ${plural(rows.length, "herdr workspace")}, named as shown. Ask me only about the ones that are unclear.`
  const lines = rows.map((project) => {
    const where = project.repo === null ? "no GitHub repo" : `GitHub repo ${project.repo}`
    const fold = project.fold === null ? "" : `, +${plural(project.fold.count, project.fold.kind === "worktrees" ? "worktree" : "clone")}`
    return `- ${names.get(foundKey(project)) ?? project.name}: ${project.folder} (${where}${fold})`
  })
  let text = head
  for (const line of lines) {
    if (text.length + line.length + 1 > MAX_JOB_TEXT) break
    text += `\n${line}`
  }
  return text
}
