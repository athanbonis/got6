import type { ToolReader } from "../core/readTool.js"
import { foundSince, itemsFromSeen, type SeenFolder, type SourceItem } from "../../shared/foundProjects.js"
import { herdrItems } from "./importHerdr.js"
import { gitFolderItems, type GitFolderDeps } from "./importGitFolders.js"
import { tmuxItems } from "./importTmux.js"

// Setup's "Your projects": every source asked at once, each failing soft on its own. A source that is missing, down,
// slow or unreadable adds nothing. History and git finds older than FOUND_DAYS are left out.

export interface ImportSourceDeps {
  read: ToolReader
  gitFolders: GitFolderDeps
  // The agents' own history folders (Claude, Codex), since a date.
  history: (since: number) => Promise<SeenFolder[]>
  now: () => number
}

export async function gatherItems(deps: ImportSourceDeps): Promise<SourceItem[]> {
  const now = deps.now()
  const since = foundSince(now)
  const soft = (work: Promise<SourceItem[]>): Promise<SourceItem[]> => work.catch(() => [])
  const [herdr, tmux, git, history] = await Promise.all([
    soft(herdrItems(deps.read, now)),
    soft(tmuxItems(deps.read)),
    soft(gitFolderItems(deps.gitFolders)),
    soft(deps.history(since).then(itemsFromSeen)),
  ])
  return [...herdr, ...tmux, ...git.filter((item) => item.lastUsed >= since), ...history]
}
