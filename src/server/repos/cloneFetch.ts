import { classifyCloneFailure } from "./cloneJobs.js"

// Shared clones: one `git fetch origin` updates every space that uses the clone. One at a time per clone; a second
// request while one runs shares its result. A failed fetch is a false, never an error. Agent-neutral.
// A fetch refused for a missing sign-in marks the repo until a fetch works, so its spaces show one line about it.

export const FETCH_STALE_MS = 5 * 60 * 1000

export interface FetchTarget {
  id: string
  path: string
  fetchedAt?: number
}

// "auth": the remote refused for a missing or expired sign-in.
export type FetchOutcome = "ok" | "auth" | "failed"

// The outcome of a finished `git fetch`, from its exit code and output.
export function fetchOutcome(result: { code: number; output: string }): FetchOutcome {
  if (result.code === 0) return "ok"
  return classifyCloneFailure(result.output) === "auth" ? "auth" : "failed"
}

export interface CloneFetcher {
  // Fetches now (or joins the running fetch); false when it failed.
  fetchNow(repo: FetchTarget): Promise<boolean>
  // Fetches only when the last fetch is over 5 minutes old (or none); failure is ignored.
  refreshIfStale(repo: FetchTarget): Promise<void>
  // True after a fetch failed for sign-in, until one works.
  needsSignIn(id: string): boolean
}

export interface CloneFetcherDeps {
  // `git fetch origin` in the folder, network-pinned.
  run: (folder: string) => Promise<FetchOutcome>
  now: () => number
  setFetched: (id: string, at: number) => Promise<void>
}

export function createCloneFetcher(deps: CloneFetcherDeps): CloneFetcher {
  const running = new Map<string, Promise<boolean>>()
  const signIn = new Set<string>()
  const fetchNow = (repo: FetchTarget): Promise<boolean> => {
    const joined = running.get(repo.path)
    if (joined !== undefined) return joined
    const job = (async (): Promise<boolean> => {
      try {
        const outcome = await deps.run(repo.path)
        if (outcome === "auth") signIn.add(repo.id)
        if (outcome !== "ok") return false
        signIn.delete(repo.id)
        await deps.setFetched(repo.id, deps.now()).catch(() => undefined)
        return true
      } catch {
        return false
      }
    })().finally(() => running.delete(repo.path))
    running.set(repo.path, job)
    return job
  }
  return {
    fetchNow,
    refreshIfStale: async (repo) => {
      if (repo.fetchedAt !== undefined && deps.now() - repo.fetchedAt <= FETCH_STALE_MS) return
      await fetchNow(repo)
    },
    needsSignIn: (id) => signIn.has(id),
  }
}
