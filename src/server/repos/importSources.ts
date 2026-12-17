import type { ToolReader } from "../core/readTool.js"
import { foundSince, itemsFromSeen, SOURCE_ORDER, type SeenFolder, type SourceId, type SourceItem } from "../../shared/foundProjects.js"
import { herdrResult } from "./importHerdr.js"
import { gitFolderItems, type GitFolderDeps } from "./importGitFolders.js"
import { orcaItems } from "./importOrca.js"
import type { OrcaIdentityDeps } from "./orcaIdentity.js"
import { tmuxResult } from "./importTmux.js"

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

// What one source found, and whether it could be asked at all.
export interface SourceResult {
  items: SourceItem[]
  // installed: it answered (a source with nothing to find still counts); not_running: installed, no answer.
  availability: "installed" | "not_running" | "not_installed"
  // A short line for the owner, such as Orca installed but not answering.
  note: string | null
}

const NOTHING: SourceResult = { items: [], availability: "installed", note: null }

// One task per source; a task never throws.
export function sourceTasks(deps: ImportSourceDeps): Record<SourceId, () => Promise<SourceResult>> {
  const now = deps.now()
  const since = foundSince(now)
  const soft = (work: () => Promise<SourceResult>, failed: SourceResult = NOTHING) => (): Promise<SourceResult> => work().catch(() => failed)
  const { orca } = deps
  return {
    herdr: soft(async () => {
      const { items, state } = await herdrResult(deps.read, now)
      return { items, availability: state === "found" ? "installed" : state, note: null }
    }),
    orca: soft(async () => {
      if (orca === undefined) return { ...NOTHING, availability: "not_installed" }
      const { items, note, answer } = await orcaItems(deps.read, orca)
      return { items, note, availability: answer === "missing" ? "not_installed" : answer === "ready" ? "installed" : "not_running" }
    }),
    tmux: soft(async () => {
      const { items, state } = await tmuxResult(deps.read)
      return { items, availability: state === "found" ? "installed" : state, note: null }
    }),
    git: soft(async () => ({ ...NOTHING, items: (await gitFolderItems(deps.gitFolders)).filter((item) => item.lastUsed >= since) })),
    history: soft(async () => ({ ...NOTHING, items: itemsFromSeen(await deps.history(since)) })),
  }
}

export interface Gathered {
  items: SourceItem[]
  // Short lines for the owner, such as Orca installed but not answering.
  notes: string[]
}

export async function gather(deps: ImportSourceDeps): Promise<Gathered> {
  const tasks = sourceTasks(deps)
  const results = await Promise.all(SOURCE_ORDER.map((id) => tasks[id]()))
  return { items: results.flatMap((result) => result.items), notes: results.flatMap((result) => (result.note === null ? [] : [result.note])) }
}

export async function gatherItems(deps: ImportSourceDeps): Promise<SourceItem[]> {
  return (await gather(deps)).items
}
