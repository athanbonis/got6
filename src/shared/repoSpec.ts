export interface RepoSpec {
  org: string
  repo: string
}

// GitHub's own rules: an owner is letters, digits and single dashes; a repo name letters, digits, dots, dashes, underscores.
const ORG = /^[A-Za-z0-9](?:[A-Za-z0-9]|-(?=[A-Za-z0-9])){0,38}$/
const REPO = /^[A-Za-z0-9._-]{1,100}$/
const HTTPS_GITHUB = /^https:\/\/github\.com\/([^/]+)\/([^/]+?)\/?$/i
const SSH_GITHUB = /^(?:ssh:\/\/)?git@github\.com[:/]([^/]+)\/([^/]+?)\/?$/i
const SHORT = /^([^/]+)\/([^/]+)$/
const MAX_INPUT = 200

function checked(org: string, rawRepo: string): RepoSpec | null {
  const repo = rawRepo.toLowerCase().endsWith(".git") ? rawRepo.slice(0, -4) : rawRepo
  if (!ORG.test(org) || !REPO.test(repo)) return null
  // "." and "..", and names ending in a dot (Windows drops trailing dots), would leave the managed folder; a leading dash reads as an option.
  if (repo.endsWith(".") || repo.startsWith("-")) return null
  return { org, repo }
}

// Accepts `org/repo` or `https://github.com/org/repo(.git)`; nothing else.
export function parseRepoSpec(input: unknown): RepoSpec | null {
  if (typeof input !== "string") return null
  const text = input.trim()
  if (text === "" || text.length > MAX_INPUT) return null
  const match = HTTPS_GITHUB.exec(text) ?? (text.includes(":") ? null : SHORT.exec(text))
  return match ? checked(match[1] ?? "", match[2] ?? "") : null
}

// What `git remote get-url origin` may say for a GitHub clone: HTTPS or SSH.
export function remoteRepoSpec(url: string): RepoSpec | null {
  const text = url.trim()
  const match = HTTPS_GITHUB.exec(text) ?? SSH_GITHUB.exec(text)
  return match ? checked(match[1] ?? "", match[2] ?? "") : null
}

// A GitHub owner (user or org) name, as given; null when it is not one.
export function checkOwnerName(input: unknown): string | null {
  if (typeof input !== "string") return null
  const text = input.trim()
  return ORG.test(text) ? text : null
}

// GitHub names are case-insensitive.
export function sameOwner(a: string, b: string): boolean {
  return a.toLowerCase() === b.toLowerCase()
}

// GitHub names are case-insensitive.
export function sameRepo(a: RepoSpec, b: RepoSpec): boolean {
  return a.org.toLowerCase() === b.org.toLowerCase() && a.repo.toLowerCase() === b.repo.toLowerCase()
}

export function cloneUrl(spec: RepoSpec): string {
  return `https://github.com/${spec.org}/${spec.repo}.git`
}
