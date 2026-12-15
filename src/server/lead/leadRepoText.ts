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
