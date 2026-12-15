import { foundKey, groupTitle, plural, splitRecent, SOURCE_ORDER, type FoundProject, type SourceId } from "../../src/shared/foundProjects.js"
import { MAX_JOB_TEXT } from "../../src/shared/leadDesk.js"
import { checkSpaceName } from "../../src/shared/spaceName.js"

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

// The note by the button; resume is not offered yet.
export const MAKE_HELP = "Each ticked project gets a new, empty space."

// A row's name field: the name to use, or why it can't be.
export function nameProblem(name: string): string | null {
  return checkSpaceName(name, []).ok ? null : "Use 1 to 40 letters, digits, spaces, dots, dashes or underscores, starting with a letter or digit."
}

export function liveSources(found: readonly FoundProject[]): boolean {
  return found.some((project) => project.source === "herdr" || project.source === "tmux")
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
