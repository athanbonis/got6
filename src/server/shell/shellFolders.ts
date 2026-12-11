import { realpath, stat } from "node:fs/promises"
import path from "node:path"
import type { EngineSnapshot, EngineSpace } from "../engine/engine.js"

type SnapshotAgent = EngineSnapshot["agents"][number]

// The folder an existing absolute directory really is; null otherwise.
export async function realDirectory(folder: string): Promise<string | null> {
  if (folder === "" || !path.isAbsolute(folder)) return null
  try {
    const real = await realpath(folder)
    return (await stat(real)).isDirectory() ? real : null
  } catch {
    return null
  }
}

export interface ShellFolderDeps {
  // The space's folder, checked now.
  homeFolder: (space: EngineSpace, agents: readonly SnapshotAgent[]) => Promise<string | null>
  // The agent's own worktree on disk, from Got6's records; null when it has none.
  ownWorktree: (agent: SnapshotAgent) => Promise<string | null>
}

export type ShellFolderOf = (space: EngineSpace, agent: SnapshotAgent | null, snapshot: EngineSnapshot) => Promise<string | null>

// Only folders Got6 knows: the agent's own worktree, else its folder; the space's folder without an agent. Never a path from the page.
export function createShellFolders(deps: ShellFolderDeps): ShellFolderOf {
  return async (space, agent, snapshot) => {
    if (agent === null) {
      const home = await deps.homeFolder(space, snapshot.agents).catch(() => null)
      return home === null ? null : realDirectory(home)
    }
    const own = await deps.ownWorktree(agent).catch(() => null)
    const ownReal = own === null ? null : await realDirectory(own)
    return ownReal ?? realDirectory(agent.cwd)
  }
}

// A plain-folder agent's worktree, when it has exactly one.
export function onlyWorktree(record: { worktrees: readonly { folder: string }[] } | null): string | null {
  return record !== null && record.worktrees.length === 1 ? record.worktrees[0].folder : null
}
