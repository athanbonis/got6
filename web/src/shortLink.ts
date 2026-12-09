import { linkInfo } from "../../src/shared/linkKinds.js"
import { linkKind, type LinkBrand } from "./linkBrand.js"

// A short chip label for a link; kind picks the brand icon.
export interface ShortLink {
  label: string
  kind: LinkBrand | null
}

const MAX_LABEL = 40
const MAX_REPO = 32
const ELLIPSIS = "…"
const SHA = /^[0-9a-f]{7,40}$/i
const NUMBER = /^\d{1,9}$/
const LINE = /^L(\d{1,7})/
const SLACK_ID = /^[CGDW][A-Z0-9]{6,}$/
const SLACK_MESSAGE = /^p\d+$/
const SLACK_CHANNEL_PARTS = new Set(["archives", "messages", "channels"])
// Top-level GitHub pages that are not an owner name.
const GITHUB_RESERVED = new Set([
  "orgs", "users", "settings", "notifications", "search", "marketplace", "apps", "sponsors",
  "topics", "collections", "features", "enterprises", "login", "explore", "pulls", "issues", "codespaces",
])
const GITHUB_SECTIONS: Record<string, string> = {
  actions: "Actions",
  releases: "Releases",
  tags: "Tags",
  branches: "Branches",
  commits: "Commits",
  compare: "Compare",
  wiki: "Wiki",
  discussions: "Discussions",
  projects: "Projects",
  security: "Security",
  settings: "Settings",
  pulls: "Pull requests",
  issues: "Issues",
  pulse: "Insights",
  graphs: "Insights",
  milestones: "Milestones",
  labels: "Labels",
  packages: "Packages",
  deployments: "Deployments",
}

export function cutEnd(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max - 1)}${ELLIPSIS}`
}

function cutMiddle(text: string, max: number): string {
  if (text.length <= max) return text
  const head = Math.ceil((max - 1) / 2)
  return `${text.slice(0, head)}${ELLIPSIS}${text.slice(text.length - (max - 1 - head))}`
}

function decode(part: string): string {
  try {
    return decodeURIComponent(part)
  } catch {
    return part
  }
}

function segments(path: string): string[] {
  return path.split("/").filter((part) => part !== "").map(decode)
}

function hostOf(parsed: URL): string {
  return parsed.hostname.toLowerCase().replace(/\.$/, "").replace(/^www\./, "")
}

function plain(parsed: URL): string {
  const host = hostOf(parsed)
  const parts = segments(parsed.pathname)
  if (parts.length === 0) return cutEnd(host, MAX_LABEL)
  const tail = parts.length === 1 ? parts[0] : `…/${parts.at(-1)}`
  return cutEnd(`${host}/${tail}`, MAX_LABEL)
}

function fileLabel(repo: string, rest: string[], hash: string): string {
  // rest is [ref, ...path]; the ref may hold slashes, so only the last part is trusted.
  const file = rest.length > 1 ? rest.at(-1) : undefined
  if (file === undefined) return repo
  const line = LINE.exec(hash.replace(/^#/, ""))
  return `${repo} › ${cutEnd(file, MAX_LABEL - 8)}${line === null ? "" : `:${line[1]}`}`
}

function github(parsed: URL): string | null {
  if (hostOf(parsed) !== "github.com") return null
  const parts = segments(parsed.pathname)
  if (parts.length === 0) return "GitHub"
  const [owner, name, section, ...rest] = parts
  if (GITHUB_RESERVED.has(owner.toLowerCase())) return null
  if (name === undefined) return cutEnd(owner, MAX_LABEL)
  const repo = cutMiddle(`${owner}/${name.replace(/\.git$/, "")}`, MAX_REPO)
  if (section === undefined) return repo
  const first = rest.at(0)
  if ((section === "pull" || section === "issues") && first !== undefined && NUMBER.test(first)) {
    return `${repo}#${first.replace(/^0+(?=\d)/, "")}`
  }
  if (section === "commit" && first !== undefined && SHA.test(first)) return `${repo}@${first.slice(0, 7).toLowerCase()}`
  if (section === "blob" || section === "tree") return fileLabel(repo, rest, parsed.hash)
  const named = GITHUB_SECTIONS[section.toLowerCase()]
  return named === undefined ? repo : `${repo} · ${named}`
}

function slack(parsed: URL): string {
  const parts = segments(parsed.pathname)
  const at = parts.findIndex((part) => SLACK_CHANNEL_PARTS.has(part.toLowerCase()))
  const channel = at === -1 ? undefined : parts.at(at + 1)
  if (channel !== undefined && !SLACK_ID.test(channel)) return cutEnd(`Slack · #${channel.replace(/^#/, "")}`, MAX_LABEL)
  const message = parts.some((part) => SLACK_MESSAGE.test(part)) || parsed.searchParams.has("thread_ts")
  return message ? "Slack message" : "Slack"
}

export function shortLink(url: string): ShortLink {
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return { label: cutEnd(url, MAX_LABEL), kind: null }
  }
  const kind = linkKind(url)
  if (kind === "slack") return { label: slack(parsed), kind }
  if (kind === "github") return { label: github(parsed) ?? plain(parsed), kind }
  // A Jira or Linear ticket is just its key: "ABC-7492".
  if (kind === "ticket") return { label: linkInfo(url)?.short ?? plain(parsed), kind }
  return { label: plain(parsed), kind }
}

// Inside message text a GitHub or Slack mark already says where a link goes, so the chip keeps only what tells it apart:
// "org/repo@4e6ddde" → "4e6ddde", "org/repo#12" → "#12", "org/repo › a.ts:4" → "a.ts:4", "org/repo" → "repo", "Slack · #dev" → "#dev".
export function compactLabel(link: ShortLink): string {
  const { label, kind } = link
  if (kind === "slack") {
    if (label.startsWith("Slack · ")) return label.slice("Slack · ".length)
    return label === "Slack message" ? "message" : label
  }
  if (kind !== "github") return label
  const repo = /^([^/\s]+)\/([^@#\s›·]+)(.*)$/.exec(label)
  if (repo === null) return label
  const rest = repo[3]
  if (rest === "") return repo[2]
  if (rest.startsWith("@")) return rest.slice(1)
  if (rest.startsWith("#")) return rest
  if (rest.startsWith(" › ") || rest.startsWith(" · ")) return rest.slice(3)
  return label
}
