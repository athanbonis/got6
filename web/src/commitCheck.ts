import { createContext, useContext, useEffect, useMemo, useSyncExternalStore } from "react"
import { MAX_COMMIT_CHECKS } from "../../src/shared/commitRefs.js"
import { isRecord } from "../../src/shared/guards.js"
import { apiFetch } from "./apiFetch.js"
import { headerRepoLinks, githubRepoOf } from "./repoLinks.js"
import type { Space } from "../../src/shared/types.js"
import { addRefLinks, commitCandidates, type RefTarget } from "./refLinks.js"
import type { Block } from "./richText.js"

// Which of a message's hash-like words are commits in the space's repo: asked once per space, repo and hash, kept for the session.
// A "no" is asked again after a minute (the commit may be pushed or fetched later).

const NO_AGAIN_MS = 60_000
type Answer = { ok: boolean; at: number } | "asking"
const answers = new Map<string, Answer>()
const listeners = new Set<() => void>()
let version = 0

const keyOf = (space: string, repo: string, hash: string): string => `${space}\n${repo.toLowerCase()}\n${hash}`

function changed(): void {
  version++
  for (const listener of listeners) listener()
}

async function ask(space: string, repo: string, hashes: string[]): Promise<void> {
  let found: string[] | null = null
  try {
    const response = await apiFetch(`/api/spaces/${encodeURIComponent(space)}/commits?repo=${encodeURIComponent(repo)}&h=${hashes.join(",")}`)
    const body: unknown = response.ok ? await response.json() : null
    if (isRecord(body) && Array.isArray(body.found)) found = body.found.filter((hash): hash is string => typeof hash === "string")
  } catch {
    found = null
  }
  const at = Date.now()
  for (const hash of hashes) answers.set(keyOf(space, repo, hash), { ok: found?.includes(hash) === true, at })
  changed()
}

function request(space: string, repo: string, hashes: readonly string[]): void {
  const now = Date.now()
  const wanted = hashes.filter((hash) => {
    const known = answers.get(keyOf(space, repo, hash))
    return known === undefined || (known !== "asking" && !known.ok && now - known.at > NO_AGAIN_MS)
  })
  for (let i = 0; i < wanted.length; i += MAX_COMMIT_CHECKS) {
    const part = wanted.slice(i, i + MAX_COMMIT_CHECKS)
    for (const hash of part) answers.set(keyOf(space, repo, hash), "asking")
    void ask(space, repo, part)
  }
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

// The space's GitHub repo for links: its home folder's origin, else its first one (attached repos first, then the owner's and Got6's links); null when it has none.
export function refRepoOf(space: Pick<Space, "github" | "attachedRepos" | "links" | "autoLinks">): string | null {
  if (space.github !== undefined) return githubRepoOf(`https://github.com/${space.github}`)
  const first = headerRepoLinks(space)[0]
  return first === undefined ? null : githubRepoOf(first.url)
}

export interface RefSpaces {
  repoOf(spaceId: string): string | null
}
// How to find a space's repo; without it (the phone's own screen) nothing is linked.
export const RefSpacesContext = createContext<RefSpaces | null>(null)
// The space the message being drawn belongs to.
export const RefSpaceContext = createContext<string | null>(null)

// Blocks with #N and verified commit hashes as links. Runs the check for hash-like words the repo is not yet known to have.
export function useRefLinks(blocks: Block[]): Block[] {
  const spaces = useContext(RefSpacesContext)
  const spaceId = useContext(RefSpaceContext)
  const repo = spaces === null || spaceId === null ? null : spaces.repoOf(spaceId)
  const candidates = useMemo(() => (repo === null ? [] : commitCandidates(blocks)), [repo, blocks])
  useEffect(() => {
    if (repo !== null && spaceId !== null && candidates.length > 0) request(spaceId, repo, candidates)
  }, [repo, spaceId, candidates])
  const seen = useSyncExternalStore(subscribe, () => version)
  return useMemo(() => {
    if (repo === null || spaceId === null) return blocks
    const commits = new Set(candidates.filter((hash) => {
      const answer = answers.get(keyOf(spaceId, repo, hash))
      return answer !== undefined && answer !== "asking" && answer.ok
    }))
    const target: RefTarget = { repo, commits }
    return addRefLinks(blocks, target)
    // seen: an answer came in
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [blocks, repo, spaceId, candidates, seen])
}
