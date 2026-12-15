import { promises as fs } from "node:fs"
import os from "node:os"
import path from "node:path"
import { readTool } from "../core/readTool.js"
import { runGit } from "../core/git.js"
import { isDirectory } from "../core/folders.js"
import { agentsRecentFolders } from "../engine/adapters.js"
import { isFile } from "../settings/setupChecks.js"
import type { FoundProject } from "../../shared/foundProjects.js"
import { checkTypedFolder, type FolderCheck } from "./folderCheck.js"
import { findProjects, type FindProjectsDeps } from "./foundProjects.js"
import { listSubfolders, pathExists } from "./importGitFolders.js"
import { gather } from "./importSources.js"
import type { OrcaIdentityDeps } from "./orcaIdentity.js"
import { resolveManagedRoot } from "./managedRepo.js"
import type { OutsideRules } from "./outsideFolders.js"

const findDeps = (): Omit<FindProjectsDeps, "items"> => ({ git: runGit, isDirectory, isFile, managedRoot: resolveManagedRoot(), homedir: os.homedir() })

const HEAD_BYTES = 16 * 1024

// Read-only looks at the disk to prove Stably's Orca launcher; nothing is run.
export const orcaIdentity = (): OrcaIdentityDeps => ({
  platform: process.platform,
  home: os.homedir(),
  env: process.env,
  realpath: (file) => fs.realpath(file).catch(() => null),
  head: async (file) => {
    const handle = await fs.open(file, "r").catch(() => null)
    if (handle === null) return null
    try {
      if (!(await handle.stat()).isFile()) return null
      const buffer = Buffer.alloc(HEAD_BYTES)
      const { bytesRead } = await handle.read(buffer, 0, HEAD_BYTES, 0)
      return buffer.subarray(0, bytesRead).toString("utf8")
    } catch {
      return null
    } finally {
      await handle.close().catch(() => undefined)
    }
  },
  exists: (file) => pathExists(file),
})

export interface FoundList {
  projects: FoundProject[]
  notes: string[]
}

// Setup's "Your projects" on this computer: every source, read only.
export function projectFinder(): (spaceHomes: readonly string[]) => Promise<FoundList> {
  return async (spaceHomes) => {
    let notes: string[] = []
    const projects = await findProjects(
      {
        ...findDeps(),
        items: async () => {
          const found = await gather({
            read: readTool,
            gitFolders: { homedir: os.homedir(), subfolders: listSubfolders, hasGit: (folder) => pathExists(path.join(folder, ".git")), git: runGit },
            history: (since) => agentsRecentFolders(since, console.error),
            orca: orcaIdentity(),
            now: Date.now,
          })
          notes = found.notes
          return found.items
        },
      },
      spaceHomes,
    )
    return { projects, notes }
  }
}

// Setup's "Add a folder...": one typed path, read only.
export function folderChecker(rules: OutsideRules): (input: unknown, spaceHomes: readonly string[]) => Promise<FolderCheck> {
  return (input, spaceHomes) => checkTypedFolder(input, spaceHomes, { rules, find: findDeps(), history: (since) => agentsRecentFolders(since, console.error), now: Date.now })
}
