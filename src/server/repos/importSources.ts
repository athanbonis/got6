import type { ToolReader } from "../core/readTool.js"
import { foundSince, itemsFromSeen, type SeenFolder, type SourceItem } from "../../shared/foundProjects.js"
import { herdrItems } from "./importHerdr.js"
import { gitFolderItems, type GitFolderDeps } from "./importGitFolders.js"
import { orcaItems } from "./importOrca.js"
import type { OrcaIdentityDeps } from "./orcaIdentity.js"
import { tmuxItems } from "./importTmux.js"

// Setup's "Your projects": every source asked at once, each failing soft on its own. A source that is missing, down,
// slow or unreadable adds nothing. History and git finds older than FOUND_DAYS are left out.

export interface ImportSourceDeps {
  read: ToolReader
  gitFolders: GitFolderDeps
  // The agents' own history folders (Claude, Codex), since a date.
  history: (since: number) => Promise<SeenFolder[]>
  // Where to look for Stably's Orca without running anything; absent means Orca is not asked.
  orca?: OrcaIdentityDeps
  now: () => number
}

export interface Gathered {
  items: SourceItem[]
  // Short lines for the owner, such as Orca installed but not answering.
  notes: string[]
}

export async function gather(deps: ImportSourceDeps): Promise<Gathered> {
  const now = deps.now()
  const since = foundSince(now)
  const soft = (work: Promise<SourceItem[]>): Promise<SourceItem[]> => work.catch(() => [])
  const { orca } = deps
  const [herdr, orcaFound, tmux, git, history] = await Promise.all([
    soft(herdrItems(deps.read, now)),
    orca === undefined ? { items: [], note: null } : orcaItems(deps.read, orca).catch(() => ({ items: [] as SourceItem[], note: null })),
    soft(tmuxItems(deps.read)),
    soft(gitFolderItems(deps.gitFolders)),
    soft(deps.history(since).then(itemsFromSeen)),
  ])
  return { items: [...herdr, ...orcaFound.items, ...tmux, ...git.filter((item) => item.lastUsed >= since), ...history], notes: orcaFound.note === null ? [] : [orcaFound.note] }
}

export async function gatherItems(deps: ImportSourceDeps): Promise<SourceItem[]> {
  return (await gather(deps)).items
}
