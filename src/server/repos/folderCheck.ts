import { realpath } from "node:fs/promises"
import path from "node:path"
import { itemsFromSeen, type FoundProject, type SeenFolder, type SourceItem } from "../../shared/foundProjects.js"
import { isDirectory, isGitCheckout, isRemotePath, normaliseFolder } from "../core/folders.js"
import { findProjects, type FindProjectsDeps } from "./foundProjects.js"
import { expandHome, isRefusedFolder, realRules, type OutsideRules } from "./outsideFolders.js"

// Setup's "Add a folder...": one typed path checked read-only, then offered as a row like any found project. Nothing is
// approved or made here; the approval happens when the owner presses Make.

export type FolderCheckError = "bad_folder" | "folder_refused" | "not_a_repo"
export type FolderCheck = { ok: true; project: FoundProject } | { ok: false; error: FolderCheckError }

export interface FolderCheckDeps {
  rules: OutsideRules
  find: Omit<FindProjectsDeps, "items">
  // The agents' own history, for this folder's newest session.
  history: (since: number) => Promise<SeenFolder[]>
  now: () => number
}

const same = (a: string, b: string): boolean => path.resolve(a) === path.resolve(b)

export async function checkTypedFolder(input: unknown, spaceHomes: readonly string[], deps: FolderCheckDeps): Promise<FolderCheck> {
  const given = normaliseFolder(expandHome(input, deps.rules.home))
  if (given === null || isRemotePath(given) || !(await isDirectory(given))) return { ok: false, error: "bad_folder" }
  const real = await realpath(given).catch(() => null)
  if (real === null || isRemotePath(real)) return { ok: false, error: "bad_folder" }
  if (isRefusedFolder(real, await realRules(deps.rules))) return { ok: false, error: "folder_refused" }
  if (!(await isGitCheckout(real))) return { ok: false, error: "not_a_repo" }
  const history = (await deps.history(0).catch((): SeenFolder[] => [])).filter((seen) => same(seen.folder, real))
  const typed: SourceItem = { source: "git", folder: real, name: null, lastUsed: deps.now(), seen: [], chips: ["added by hand"], place: null }
  const items = async (): Promise<SourceItem[]> => [typed, ...itemsFromSeen(history)]
  const [project] = await findProjects({ ...deps.find, items }, spaceHomes)
  return project === undefined ? { ok: false, error: "bad_folder" } : { ok: true, project }
}
