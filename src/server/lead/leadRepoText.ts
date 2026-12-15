// The status line part for a space's repos: " · repo: org/repo at /path (shared with A, B) · untrusted". Agent-neutral.

export interface SpaceRepo {
  name: string
  path: string
  // Labels of the other spaces using this clone.
  sharedWith: readonly string[]
}

const MOST = 3

export function repoStatusText(repos: readonly SpaceRepo[], trusted: boolean): string {
  if (repos.length === 0) return ""
  const shown = repos.slice(0, MOST).map((repo) => `${repo.name} at ${repo.path}${repo.sharedWith.length === 0 ? "" : ` (shared with ${repo.sharedWith.join(", ")})`}`)
  const more = repos.length > MOST ? `; +${repos.length - MOST} more` : ""
  return ` · repo: ${shown.join("; ")}${more}${trusted ? "" : " · untrusted"}`
}

// What is on disk in a space's folder when no repo record covers it. Display only: a git remote is local config anyone
// can set, so it proves nothing about where the code came from. Never trusted, never a clone source.
export interface FoundRepo {
  root: string
  remote: string | null
}

const MAX_REMOTE = 120

// The remote as one short plain line: no credentials, no control characters.
export function plainRemote(remote: string): string {
  const flat = remote.replace(/[\u0000-\u001f\u007f]+/g, " ").trim().replace(/\/\/[^/@\s]*@/, "//")
  return flat.length > MAX_REMOTE ? `${flat.slice(0, MAX_REMOTE)}…` : flat
}

export function unrecordedRepoText(found: FoundRepo | null): string {
  if (found === null) return ""
  const remote = found.remote === null || plainRemote(found.remote) === "" ? "no remote" : `remote ${plainRemote(found.remote)}, not proof of origin`
  return ` · repo on disk, no record: ${plainRemote(found.root)} (${remote}) · untrusted, not approved`
}
