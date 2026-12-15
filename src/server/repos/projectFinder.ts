import os from "node:os"
import path from "node:path"
import { readTool } from "../core/readTool.js"
import { runGit } from "../core/git.js"
import { isDirectory } from "../core/folders.js"
import { agentsRecentFolders } from "../engine/adapters.js"
import { isFile } from "../settings/setupChecks.js"
import type { FoundProject } from "../../shared/foundProjects.js"
import { findProjects } from "./foundProjects.js"
import { listSubfolders, pathExists } from "./importGitFolders.js"
import { gatherItems } from "./importSources.js"
import { resolveManagedRoot } from "./managedRepo.js"

// Setup's "Your projects" on this computer: every source, read only.
export function projectFinder(): (spaceHomes: readonly string[]) => Promise<FoundProject[]> {
  return (spaceHomes) =>
    findProjects(
      {
        items: () =>
          gatherItems({
            read: readTool,
            gitFolders: { homedir: os.homedir(), subfolders: listSubfolders, hasGit: (folder) => pathExists(path.join(folder, ".git")), git: runGit },
            history: (since) => agentsRecentFolders(since, console.error),
            now: Date.now,
          }),
        git: runGit,
        isDirectory,
        isFile,
        managedRoot: resolveManagedRoot(),
        homedir: os.homedir(),
      },
      spaceHomes,
    )
}
