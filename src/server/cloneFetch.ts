// Shared clones: one `git fetch origin` updates every space that uses the clone. One at a time per clone; a second
// request while one runs shares its result. A failed fetch is a false, never an error. Agent-neutral.

export const FETCH_STALE_MS = 5 * 60 * 1000

export interface FetchTarget {
  id: string
  path: string
  fetchedAt?: number
}

export interface CloneFetcher {
  // Fetches now (or joins the running fetch); false when it failed.
  fetchNow(repo: FetchTarget): Promise<boolean>
  // Fetches only when the last fetch is over 5 minutes old (or none); failure is ignored.
  refreshIfStale(repo: FetchTarget): Promise<void>
}

export interface CloneFetcherDeps {
  // `git fetch origin` in the folder, network-pinned; true when it worked.
  run: (folder: string) => Promise<boolean>
  now: () => number
  setFetched: (id: string, at: number) => Promise<void>
}

export function createCloneFetcher(deps: CloneFetcherDeps): CloneFetcher {
  const running = new Map<string, Promise<boolean>>()
  const fetchNow = (repo: FetchTarget): Promise<boolean> => {
    const joined = running.get(repo.path)
    if (joined !== undefined) return joined
    const job = (async (): Promise<boolean> => {
      try {
        if (!(await deps.run(repo.path))) return false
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
  }
}
