import { realpath, stat } from "node:fs/promises"
import path from "node:path"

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

// Space and Agent are the engine's space and snapshot agent (engine/engine.ts); shell/ sits below the engine, so they
// are type parameters here.
export interface ShellFolderDeps<Space, Agent extends { cwd: string }> {
  // The space's folder, checked now.
  homeFolder: (space: Space, agents: readonly Agent[]) => Promise<string | null>
  // The agent's own worktree on disk, from Got6's records; null when it has none.
  ownWorktree: (agent: Agent) => Promise<string | null>
}

export type ShellFolderOf<Space, Agent> = (space: Space, agent: Agent | null, snapshot: { agents: readonly Agent[] }) => Promise<string | null>

// Only folders Got6 knows: the agent's own worktree, else its folder; the space's folder without an agent. Never a path from the page.
export function createShellFolders<Space, Agent extends { cwd: string }>(deps: ShellFolderDeps<Space, Agent>): ShellFolderOf<Space, Agent> {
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
