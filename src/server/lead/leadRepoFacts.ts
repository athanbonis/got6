import type { GitRunner } from "../core/git.js"
import type { FoundRepo } from "./leadRepoText.js"

// What git says is in a folder that has no repo record: its top folder and origin URL. Read-only and display only; the
// answer is never used for trust or as a clone source. Kept briefly, so status does not run git on every call. Agent-neutral.

const SAFE = ["-c", "core.fsmonitor=false", "--no-optional-locks"]
const KEPT_MS = 60_000

export interface RepoFacts {
  // Looks at these folders now (those not looked at lately).
  warm(folders: readonly string[]): Promise<void>
  // The last look; null when none, or the folder is not in a repo.
  of(folder: string): FoundRepo | null
}

export function createRepoFacts(git: GitRunner, now: () => number = Date.now): RepoFacts {
  const seen = new Map<string, { at: number; found: FoundRepo | null }>()
  async function look(folder: string): Promise<FoundRepo | null> {
    const top = await git(folder, [...SAFE, "rev-parse", "--show-toplevel"]).catch(() => null)
    const root = top?.code === 0 ? top.stdout.trim() : ""
    if (root === "") return null
    const remote = await git(root, [...SAFE, "remote", "get-url", "origin"]).catch(() => null)
    const url = remote?.code === 0 ? remote.stdout.trim() : ""
    return { root, remote: url === "" ? null : url }
  }
  return {
    async warm(folders) {
      await Promise.all(
        folders.map(async (folder) => {
          const last = seen.get(folder)
          if (last !== undefined && now() - last.at < KEPT_MS) return
          seen.set(folder, { at: now(), found: await look(folder) })
        }),
      )
    },
    of: (folder) => seen.get(folder)?.found ?? null,
  }
}
