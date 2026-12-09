import { parseRepoSpec, type RepoSpec } from "./repoSpec.js"

const PR_URL = /^https:\/\/github\.com\/([^/]+)\/([^/]+)\/pull\/([1-9]\d{0,9})$/

export function prUrl(spec: RepoSpec, number: number): string {
  return `https://github.com/${spec.org}/${spec.repo}/pull/${number}`
}

// Only a GitHub PR link with a valid owner and repo; anything else is never used as a link.
export function isPrUrl(url: string): boolean {
  const match = PR_URL.exec(url)
  if (!match) return false
  const spec = parseRepoSpec(`${match[1]}/${match[2]}`)
  return spec !== null && spec.org === match[1] && spec.repo === match[2]
}
