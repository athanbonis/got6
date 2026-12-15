// A space's "Trust this repo's agent settings" switch. Untrusted: agents there start without the repo's own settings
// (hooks, env) and MCP servers, so a cloned repo can't run code as the owner. Agent-neutral; each kind says how.

// A new space starts untrusted when its folder is a clone Got6 made (or an integration prepared): with a managed
// folder, any folder given is one. A plain space folder Got6 makes, or any folder without one, stays trusted.
// repoTrusted: the clone's repo is trusted after all (repoTrustPolicy.ts).
export function newSpaceTrusted(input: { managed: boolean; madeFolder: boolean; repoTrusted?: boolean }): boolean {
  return !input.managed || input.madeFolder || input.repoTrusted === true
}

// One-time permissions the owner gave on a card for the lead to clone a GitHub org/repo. Kept in memory only: a restart
// means asking again. Each card adds one use; one clone attempt (even a failed one) uses one up; each lapses after a day.
export interface CloneApprovals {
  allow(repo: string): "done"
  // True while any unexpired use is left.
  allowed(repo: string): boolean
  // Checks and uses up one permission in one step, so two calls never share it.
  take(repo: string): boolean
}

export const CLONE_APPROVAL_MS = 24 * 60 * 60 * 1000

export function createCloneApprovals(now: () => number = Date.now): CloneApprovals {
  const given = new Map<string, number[]>()
  const key = (repo: string): string => repo.trim().toLowerCase()
  const live = (repo: string): number[] => {
    const kept = (given.get(key(repo)) ?? []).filter((at) => now() - at < CLONE_APPROVAL_MS)
    if (kept.length === 0) given.delete(key(repo))
    else given.set(key(repo), kept)
    return kept
  }
  return {
    allow(repo) {
      given.set(key(repo), [...live(repo), now()])
      return "done"
    },
    allowed: (repo) => live(repo).length > 0,
    take(repo) {
      const [, ...rest] = live(repo)
      const ok = given.has(key(repo))
      if (ok) {
        if (rest.length === 0) given.delete(key(repo))
        else given.set(key(repo), rest)
      }
      return ok
    },
  }
}
