import type { SpaceLink } from "../../src/shared/spaceAbout.js"
import type { Space } from "../../src/shared/types.js"

// A GitHub org/repo name: no slashes beyond the one, no "..".
const REPO_PART = /^[A-Za-z0-9_.-]{1,100}$/

function validPart(part: string): boolean {
  return REPO_PART.test(part) && part !== "." && part !== ".."
}

// "org/repo" for a link to a GitHub repo itself (not a PR, file or commit in it); null otherwise.
export function githubRepoOf(url: string): string | null {
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return null
  }
  if (parsed.protocol !== "https:" || parsed.hostname.toLowerCase() !== "github.com") return null
  const parts = parsed.pathname.replace(/\/+$/, "").split("/").slice(1)
  if (parts.length !== 2) return null
  const [org, repo] = [parts[0], parts[1].replace(/\.git$/i, "")]
  return validPart(org) && validPart(repo) ? `${org}/${repo}` : null
}

function repoKey(name: string): string {
  return name.toLowerCase()
}

// The header under the space name: only its GitHub repos, attached ones first, then owner or auto links to a repo; each once.
export function headerRepoLinks(space: Pick<Space, "github" | "attachedRepos" | "links" | "autoLinks">): SpaceLink[] {
  const seen = new Set<string>()
  const out: SpaceLink[] = []
  const add = (name: string, label: string): void => {
    if (seen.has(repoKey(name))) return
    seen.add(repoKey(name))
    out.push({ label, url: `https://github.com/${name}` })
  }
  for (const repo of space.attachedRepos ?? []) {
    const name = repo.github === undefined ? null : githubRepoOf(`https://github.com/${repo.github}`)
    if (name !== null) add(name, name)
  }
  for (const link of [...space.links, ...(space.autoLinks ?? [])]) {
    const name = githubRepoOf(link.url)
    if (name !== null) add(name, link.label.trim() === "" ? name : link.label)
  }
  // The home folder's own repo last, so an owner's label for it wins.
  const home = space.github === undefined ? null : githubRepoOf(`https://github.com/${space.github}`)
  if (home !== null) add(home, home)
  return out
}

// The space's attached GitHub repos, at the top of Links: derived, never stored. One already in the owner's links is left out.
export function attachedRepoLinks(space: Pick<Space, "attachedRepos" | "links">): SpaceLink[] {
  const owned = new Set(space.links.flatMap((link) => githubRepoOf(link.url) ?? []).map(repoKey))
  const seen = new Set<string>()
  const out: SpaceLink[] = []
  for (const repo of space.attachedRepos ?? []) {
    const name = repo.github === undefined ? null : githubRepoOf(`https://github.com/${repo.github}`)
    if (name === null || owned.has(repoKey(name)) || seen.has(repoKey(name))) continue
    seen.add(repoKey(name))
    out.push({ label: name, url: `https://github.com/${name}` })
  }
  return out
}
