import type { FastifyInstance } from "fastify"
import { COMMIT_HASH, MAX_COMMIT_CHECKS } from "../../shared/commitRefs.js"
import { parseRepoSpec, remoteRepoSpec } from "../../shared/repoSpec.js"
import type { EngineSnapshot, EngineSpace } from "../engine/engine.js"
import type { GitRunner } from "../core/git.js"
import { queryText, stringParam } from "../core/requestParams.js"

// Which of some hashes are commits in a space's repo, so the chat links only real ones. Read-only: `git cat-file -e`
// in the repo's folder (an argument array, no shell, git's own timeout); unknown space is 404. A "yes" is kept for
// good (commits never go away that fast), a "no" for half a minute.

export interface CommitCheckDeps {
  poller: { current(): EngineSnapshot | null }
  git: GitRunner
  // The folders that hold the space's `repo` (org/repo) checkout.
  foldersOf: (space: EngineSpace, repo: string) => Promise<string[]>
  now?: () => number
}

const NO_KEEP_MS = 30_000
const MAX_CACHE = 5000

// Attached repos that are `repo` on GitHub; else the home folder when its origin is `repo` (a plain-folder space has none).
export async function foldersHolding(repo: string, attached: ReadonlyArray<{ path: string; github?: string }>, home: string | null, git: GitRunner): Promise<string[]> {
  const same = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase()
  const matching = attached.filter((item) => item.github !== undefined && same(item.github, repo)).map((item) => item.path)
  if (matching.length > 0 || home === null) return matching
  const origin = await git(home, ["remote", "get-url", "origin"])
  const spec = origin.code === 0 ? remoteRepoSpec(origin.stdout) : null
  return spec !== null && same(`${spec.org}/${spec.repo}`, repo) ? [home] : []
}

export async function existingCommits(folders: readonly string[], hashes: readonly string[], git: GitRunner, cache: Map<string, number | true>, now: () => number): Promise<string[]> {
  const found: string[] = []
  for (const hash of hashes) {
    let has = false
    for (const folder of folders) {
      const key = `${folder}\n${hash}`
      const known = cache.get(key)
      if (known === true || (known !== undefined && now() < known)) {
        has = known === true
      } else {
        const result = await git(folder, ["cat-file", "-e", `${hash}^{commit}`])
        if (cache.size >= MAX_CACHE) cache.clear()
        cache.set(key, result.code === 0 ? true : now() + NO_KEEP_MS)
        has = result.code === 0
      }
      if (has) break
    }
    if (has) found.push(hash)
  }
  return found
}

export function registerCommitCheckRoutes(app: FastifyInstance, deps: CommitCheckDeps): void {
  const cache = new Map<string, number | true>()
  const now = deps.now ?? Date.now
  app.get("/api/spaces/:workspaceId/commits", async (request, reply) => {
    const id = stringParam(request, "workspaceId")
    const repo = queryText(request, "repo", 200)
    const list = queryText(request, "h", MAX_COMMIT_CHECKS * 41)
    const hashes = typeof list === "string" ? list.split(",") : []
    if (typeof repo !== "string" || parseRepoSpec(repo) === null || hashes.length === 0 || hashes.length > MAX_COMMIT_CHECKS || !hashes.every((hash) => COMMIT_HASH.test(hash))) return reply.code(400).send({ error: "bad_query" })
    const space = deps.poller.current()?.spaces.find((candidate) => candidate.id === id)
    if (!space) return reply.code(404).send({ error: "not_found" })
    const folders = await deps.foldersOf(space, repo)
    return reply.send({ found: await existingCommits(folders, hashes, deps.git, cache, now) })
  })
}
