// A pull request URL on GitHub or a GitHub Enterprise host: https://host/owner/repo/pull/123.
const PR_URL = /https?:\/\/([A-Za-z0-9.-]+)\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)\/pull\/(\d+)/gi

// The canonical form of each PR URL in the text, in order of first mention; tabs like /files are dropped.
export function findPrUrls(text: string): string[] {
  const found: string[] = []
  for (const match of text.matchAll(PR_URL)) {
    const [, host, owner, repo, number] = match
    const url = `https://${host.toLowerCase()}/${owner}/${repo}/pull/${number}`
    if (!found.some((seen) => samePr(seen, url))) found.push(url)
  }
  return found
}

// Hosts, owners and repos are case-insensitive on GitHub.
export function samePr(a: string, b: string): boolean {
  return a.toLowerCase() === b.toLowerCase()
}
