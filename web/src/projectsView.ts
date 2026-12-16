import { foundKey, groupTitle, plural, splitRecent, stateText, SOURCE_ORDER, type FoundProject, type SourceId } from "../../src/shared/foundProjects.js"
import { MAX_JOB_TEXT } from "../../src/shared/leadDesk.js"
import { checkSpaceName } from "../../src/shared/spaceName.js"
import type { FolderCheckError } from "./setupApi.js"

// What Setup's "Your projects" shows, as plain data: rows by source, the recent ones first and the rest behind "More".

export interface ProjectGroup {
  source: SourceId
  title: string
  projects: FoundProject[]
}

export interface ProjectsView {
  groups: ProjectGroup[]
  // How many sit behind "More"; 0 when all are shown.
  hidden: number
}

export function projectsView(found: readonly FoundProject[], showOlder: boolean, now: number): ProjectsView {
  const { recent, older } = splitRecent(found, now)
  const shown = showOlder ? [...recent, ...older] : recent
  const groups = SOURCE_ORDER.flatMap((source) => {
    const projects = shown.filter((project) => project.source === source)
    return projects.length === 0 ? [] : [{ source, title: groupTitle(source, projects), projects }]
  })
  return { groups, hidden: showOlder ? 0 : older.length }
}

export const MORE_TEXT = (count: number): string => `More · ${count} older than 14 days`

// The note by the button.
export const MAKE_HELP = "Ticked sessions resume in their new space (if available). The rest start empty."

export const RESUME_TEXT = "Resume this session in the space"
// One line under a row that will be made on its own folder; the tick is the approval.
export const APPROVAL_TEXT = "Ticking approves using this folder where it is. Each agent works in its own worktree in it, never in your checkout."
export const ADD_FOLDER_HELP = "A git folder on this computer. Got6 only looks at it; nothing is made until you press the button."

export const FOLDER_CHECK_TEXT: Record<FolderCheckError, string> = {
  bad_folder: "Got6 could not find that folder.",
  folder_refused: "Got6 can't use that folder: it is your home folder, or one of Got6's own.",
  not_a_repo: "That folder is not a git repository, so Got6 can't use it.",
  network: "Could not reach Got6. Try again.",
}

// The right-hand note on a row; a row made on its own folder says so.
export function rowNote(project: FoundProject, outside: boolean): string {
  return outside && project.state !== "has_space" ? "your folder, used in place · new space" : stateText(project)
}

// A folder the owner typed: added to the list once, by its key; a repeat changes nothing.
export function withTyped(found: readonly FoundProject[], typed: readonly FoundProject[], project: FoundProject): { typed: FoundProject[]; key: string; repeat: boolean } {
  const key = foundKey(project)
  const repeat = [...found, ...typed].some((other) => foundKey(other) === key)
  return { typed: repeat ? [...typed] : [project, ...typed], key, repeat }
}

// A row's name field: the name to use, or why it can't be.
export function nameProblem(name: string): string | null {
  return checkSpaceName(name, []).ok ? null : "Use 1 to 40 letters, digits, spaces, dots, dashes or underscores, starting with a letter or digit."
}

export function liveSources(found: readonly FoundProject[]): boolean {
  return found.some((project) => project.source === "herdr" || project.source === "orca" || project.source === "tmux")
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
