import path from "node:path"
import type { AgentFolder } from "../../shared/types.js"
import { describeFolder, gitDirTarget, isRemotePath, lastSegment, readBoundedFile, type ReadSmall } from "../core/folders.js"

export interface AgentFolders {
  // Looks up every folder not looked up within the ttl; never rejects.
  refresh(cwds: string[]): Promise<void>
  // undefined when not looked up yet.
  get(cwd: string): AgentFolder | null | undefined
}

type Describe = (cwd: string) => Promise<AgentFolder | null>

const TTL_MS = 10_000
const MAX_GIT_FILE_BYTES = 512
const WORKTREE_GIT_DIR = /^(.*)[\\/]\.git[\\/]worktrees[\\/][^\\/]+[\\/]?$/

export function mainRepoOf(gitDir: string): string | null {
  const main = WORKTREE_GIT_DIR.exec(gitDir)?.[1]
  return main ? lastSegment(main) : null
}

export async function describeAgentFolder(cwd: string, options: { read?: ReadSmall } = {}): Promise<AgentFolder | null> {
  const read = options.read ?? ((file: string) => readBoundedFile(file, MAX_GIT_FILE_BYTES))
  // Never stat a share: the poll must not open network connections.
  if (cwd === "" || !path.isAbsolute(cwd) || isRemotePath(cwd)) return null
  try {
    const info = await describeFolder(cwd, { read })
    if (!info.isRepo) return null
    // Only a worktree's .git is a file; reading a .git directory gives null.
    const gitDir = gitDirTarget(cwd, await read(path.join(cwd, ".git")))
    const main = gitDir === null ? null : mainRepoOf(gitDir)
    return { repo: main ?? info.repo, branch: info.branch, isWorktree: main !== null }
  } catch {
    return null
  }
}

export function createAgentFolders(options: { describe?: Describe; now?: () => number; ttlMs?: number } = {}): AgentFolders {
  const describe = options.describe ?? ((cwd: string) => describeAgentFolder(cwd))
  const now = options.now ?? Date.now
  const ttlMs = options.ttlMs ?? TTL_MS
  const known = new Map<string, { at: number; folder: AgentFolder | null }>()
  const pending = new Map<string, Promise<void>>()

  const lookUp = (cwd: string): Promise<void> => {
    const running = pending.get(cwd)
    if (running) return running
    const at = now()
    const work = describe(cwd)
      .catch(() => null)
      .then((folder) => {
        known.set(cwd, { at, folder })
        pending.delete(cwd)
      })
    pending.set(cwd, work)
    return work
  }

  return {
    async refresh(cwds) {
      const wanted = new Set(cwds.filter((cwd) => cwd !== ""))
      for (const cwd of known.keys()) if (!wanted.has(cwd)) known.delete(cwd)
      const stale = [...wanted].filter((cwd) => {
        const entry = known.get(cwd)
        return entry === undefined || now() - entry.at >= ttlMs
      })
      await Promise.all(stale.map(lookUp))
    },
    get(cwd) {
      return cwd === "" ? null : known.get(cwd)?.folder
    },
  }
}
