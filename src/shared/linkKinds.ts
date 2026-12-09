export type LinkKind = "pr" | "issue" | "commit" | "slack" | "jira" | "linear" | "confluence" | "doc" | "sheet" | "slides" | "claude-doc"

export interface LinkClass {
  kind: LinkKind
  label: string
  host: string
}

// What a known link is, with a key that is the same for every way of writing it (null: a shape never auto-added).
export interface LinkInfo extends LinkClass {
  key: string | null
  // A short label for an auto-added link, at most MAX_SHORT_LABEL.
  short: string
  // owner/repo for GitHub links, lowercase; "" otherwise.
  repo: string
}

// Bounds keep a hostile link from making a huge button.
const MAX_URL = 2048
const MAX_JIRA_KEY = 20
const MAX_REPO = 40
export const MAX_SHORT_LABEL = 40
const GITHUB_PATH = /^\/([^/]+)\/([^/]+)\/(pull|issues)\/(\d{1,9})(?:\/|$)/
const COMMIT_PATH = /^\/([^/]+)\/([^/]+)\/commit\/([0-9a-f]{7,40})(?:\/|$)/i
const JIRA_PATH = /^\/browse\/([a-z][a-z0-9_]*-\d+)(?:\/|$)/i
const CONFLUENCE_PAGE = /^\/wiki\/spaces\/[^/]+\/pages\/(\d{1,20})(?:\/|$)/
const LINEAR_PATH = /^\/[^/]+\/issue\/([a-z][a-z0-9]{0,9}-\d{1,9})(?:\/|$)/i
const SLACK_ARCHIVE = /^\/archives\/([A-Z0-9]{1,20})\/p(\d{10,20})(?:\/|$)/
const GOOGLE_ID = /^\/[a-z]+\/d\/([A-Za-z0-9_-]{10,100})(?:\/|$)/
const CLAUDE_DOC = /\/artifacts?\/([A-Za-z0-9_-]{4,100})(?:\/|$)/
const ELLIPSIS = "…"
const GOOGLE_KINDS: ReadonlyArray<{ prefix: string; kind: LinkKind; label: string; short: string }> = [
  { prefix: "/document/", kind: "doc", label: "Open doc", short: "Google doc" },
  { prefix: "/spreadsheets/", kind: "sheet", label: "Open sheet", short: "Google sheet" },
  { prefix: "/presentation/", kind: "slides", label: "Open slides", short: "Google slides" },
]

type Found = Omit<LinkInfo, "host">

function parse(url: string): URL | null {
  try {
    return new URL(url)
  } catch {
    return null
  }
}

function isUnder(host: string, domain: string): boolean {
  return host.endsWith(`.${domain}`)
}

export function cutMiddle(text: string, max: number): string {
  if (text.length <= max) return text
  const head = Math.ceil((max - 1) / 2)
  return `${text.slice(0, head)}${ELLIPSIS}${text.slice(text.length - (max - 1 - head))}`
}

export function cutEnd(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max - 1).trimEnd()}${ELLIPSIS}`
}

// "PR #83 · repo", with the repo cut so the whole label fits.
function shortWith(head: string, repo: string): string {
  return `${head} · ${cutMiddle(repo, Math.max(1, MAX_SHORT_LABEL - head.length - 3))}`
}

function github(host: string, path: string): Found | null {
  const commit = COMMIT_PATH.exec(path)
  if (commit !== null) {
    const [, owner, repo, sha] = commit
    const where = cutMiddle(`${owner}/${repo}`, MAX_REPO)
    const short = sha.slice(0, 7).toLowerCase()
    const full = `${owner}/${repo}`.toLowerCase()
    return { kind: "commit", label: `Commit ${short} · ${where}`, key: `commit:${host}/${full}@${short}`, short: shortWith(`Commit ${short}`, repo), repo: full }
  }
  const match = GITHUB_PATH.exec(path)
  if (match === null) return null
  const [, owner, repo, kind, digits] = match
  const number = digits.replace(/^0+(?=\d)/, "")
  const where = cutMiddle(`${owner}/${repo}`, MAX_REPO)
  const full = `${owner}/${repo}`.toLowerCase()
  return kind === "pull"
    ? { kind: "pr", label: `PR #${number} · ${where}`, key: `pr:${host}/${full}#${number}`, short: shortWith(`PR #${number}`, repo), repo: full }
    : { kind: "issue", label: `Issue #${number} · ${where}`, key: `issue:${host}/${full}#${number}`, short: shortWith(`Issue #${number}`, repo), repo: full }
}

function slack(host: string, path: string): Found {
  const archive = SLACK_ARCHIVE.exec(path)
  const key = archive === null ? null : `slack:${host}/${archive[1]}/${archive[2]}`
  return { kind: "slack", label: "Open in Slack", key, short: "Slack message", repo: "" }
}

function atlassian(host: string, path: string): Found | null {
  const jira = JIRA_PATH.exec(path)
  if (jira !== null) {
    const issue = jira[1].toUpperCase()
    return issue.length <= MAX_JIRA_KEY ? { kind: "jira", label: issue, key: `jira:${host}/${issue}`, short: issue, repo: "" } : null
  }
  if (!path.startsWith("/wiki/")) return null
  const page = CONFLUENCE_PAGE.exec(path)
  return { kind: "confluence", label: "Open page", key: page === null ? null : `confluence:${host}/${page[1]}`, short: "Confluence page", repo: "" }
}

function google(path: string): Found | null {
  const entry = GOOGLE_KINDS.find((candidate) => path.startsWith(candidate.prefix))
  if (entry === undefined) return null
  const id = GOOGLE_ID.exec(path)
  return { kind: entry.kind, label: entry.label, key: id === null ? null : `google:${id[1]}`, short: entry.short, repo: "" }
}

function linear(path: string): Found | null {
  const match = LINEAR_PATH.exec(path)
  if (match === null) return null
  const issue = match[1].toUpperCase()
  return { kind: "linear", label: issue, key: `linear:${issue}`, short: issue, repo: "" }
}

function claudeDoc(path: string): Found | null {
  const match = CLAUDE_DOC.exec(path)
  return match === null ? null : { kind: "claude-doc", label: "Open doc", key: `claude-doc:${match[1]}`, short: "Claude doc", repo: "" }
}

function service(host: string, path: string): Found | null {
  if (host === "github.com") return github(host, path)
  if (host === "slack.com" || isUnder(host, "slack.com")) return slack(host, path)
  if (isUnder(host, "atlassian.net")) return atlassian(host, path)
  if (host === "docs.google.com") return google(path)
  if (host === "linear.app") return linear(path)
  if (host === "claude.ai") return claudeDoc(path)
  return null
}

// Only the parsed host counts, so "slack.com.evil.example" and "github.com@evil.example" are nothing.
export function linkInfo(url: string): LinkInfo | null {
  if (url.length > MAX_URL) return null
  const parsed = parse(url)
  if (parsed === null || (parsed.protocol !== "http:" && parsed.protocol !== "https:")) return null
  // URL drops a default port, so any port left is a non-default one.
  if (parsed.username !== "" || parsed.password !== "" || parsed.port !== "") return null
  const found = service(parsed.hostname, parsed.pathname)
  return found === null ? null : { ...found, host: parsed.hostname }
}

export function classifyLink(url: string): LinkClass | null {
  const info = linkInfo(url)
  return info === null ? null : { kind: info.kind, label: info.label, host: info.host }
}

// The same key for every way of writing one PR, ticket, message or doc; null for shapes never auto-added.
export function linkKey(url: string): string | null {
  return linkInfo(url)?.key ?? null
}

export function linkAccessibleName(link: Pick<LinkClass, "label" | "host">): string {
  return `${link.label}, ${link.host}, opens in a new tab`
}
