// A space's "Trust this repo's agent settings" switch. Untrusted: agents there start without the repo's own settings
// (hooks, env) and MCP servers, so a cloned repo can't run code as the owner. Agent-neutral; each kind says how.

// The run's extra start arguments: none when trusted, or for a kind that can't be held to it.
export function repoTrustArgs(trusted: boolean, untrustedArgs: (() => string[]) | undefined): string[] {
  return trusted || !untrustedArgs ? [] : untrustedArgs()
}

// A new space starts untrusted when its folder is a clone Got6 made (or an integration prepared): with a managed
// folder, any folder given is one. A plain space folder Got6 makes, or any folder without one, stays trusted.
// repoTrusted: the clone's repo is trusted after all (repoTrustPolicy.ts).
export function newSpaceTrusted(input: { managed: boolean; madeFolder: boolean; repoTrusted?: boolean }): boolean {
  return !input.managed || input.madeFolder || input.repoTrusted === true
}

// One-time permissions the owner gave on a card for the lead to clone a GitHub org/repo. Kept in memory only: a restart
// means asking again. Each is used up by one clone attempt (even one that fails) and lapses after a day.
export interface CloneApprovals {
  allow(repo: string): "done" | "already"
  allowed(repo: string): boolean
  // Checks and uses up the permission in one step, so two calls never share it.
  take(repo: string): boolean
}

export const CLONE_APPROVAL_MS = 24 * 60 * 60 * 1000

export function createCloneApprovals(now: () => number = Date.now): CloneApprovals {
  const given = new Map<string, number>()
  const key = (repo: string): string => repo.trim().toLowerCase()
  const allowed = (repo: string): boolean => {
    const at = given.get(key(repo))
    return at !== undefined && now() - at < CLONE_APPROVAL_MS
  }
  return {
    allow(repo) {
      const already = allowed(repo)
      given.set(key(repo), now())
      return already ? "already" : "done"
    },
    allowed,
    take(repo) {
      const ok = allowed(repo)
      given.delete(key(repo))
      return ok
    },
  }
}
