import { cutEnd, linkInfo, MAX_SHORT_LABEL, type LinkKind } from "./linkKinds.js"
import { checkLinkUrl } from "./spaceAbout.js"

// A link an agent says it made, ready for the space's Links.
export interface MadeLink {
  url: string
  key: string
  kind: LinkKind
  label: string
  // owner/repo for GitHub links, lowercase; "" otherwise.
  repo: string
}

const MADE_VERBS = /\b(opened|created|pushed|committed|posted|sent|drafted|filed|raised|updated|merged|wrote|published)\b/gi
const NEGATION = /\b(not|never|didn't|haven't|hasn't|wasn't|couldn't|won't|can't|cannot)\s+(\w+\s+)?$/i
const FENCE = /^\s{0,3}(`{3,}|~{3,})/
const QUOTE = /^\s{0,3}>/
const BULLET = /^\s*([-*+]|\d{1,3}[.)])\s/
const MARKDOWN_LINK = /\[([^\]]{0,200})\]\((https?:\/\/[^\s)]{1,2048})\)/gi
const BARE_URL = /https?:\/\/[^\s<>()[\]"'`]{1,2048}/gi
const TRAILING = /[.,;:!?*_~]+$/
// Words that make a link a reference, not something made: "see", "per", "from", "as in", "cf".
const REFERENCE_WORDS = new Set(["see", "per", "from", "cf"])
const CLAUSE_BREAK = /[.;:(—–]|\s-\s/g
const SLACK_CHANNEL = /(?:^|[\s(])#([a-z][a-z0-9_-]{0,79})\b/i
const GENERIC_TITLES = new Set(["here", "link", "this", "doc", "the doc", "page", "this doc", "draft", "message"])
const DOC_KINDS: ReadonlySet<LinkKind> = new Set(["doc", "sheet", "slides", "confluence", "claude-doc"])

type Candidate = { url: string; start: number; end: number; title: string }

function isTableRow(line: string): boolean {
  const trimmed = line.trim()
  if (trimmed.startsWith("|")) return true
  return (line.replace(BARE_URL, "").match(/\|/g) ?? []).length >= 2
}

// Indented four or more without a list marker: a code block.
function isIndentedCode(line: string): boolean {
  return /^( {4}|\t)/.test(line) && !BULLET.test(line)
}

// Inline code becomes spaces, so positions stay the same.
function withoutInlineCode(line: string): string {
  return line.replace(/`[^`]*`/g, (code) => " ".repeat(code.length))
}

function candidates(line: string): Candidate[] {
  const found: Candidate[] = []
  for (const match of line.matchAll(MARKDOWN_LINK)) {
    const start = match.index ?? 0
    found.push({ url: match[2], start, end: start + match[0].length, title: match[1].trim() })
  }
  for (const match of line.matchAll(BARE_URL)) {
    const start = match.index ?? 0
    if (found.some((link) => start >= link.start && start < link.end)) continue
    const url = match[0].replace(TRAILING, "")
    found.push({ url, start, end: start + url.length, title: "" })
  }
  return found.sort((a, b) => a.start - b.start)
}

// Earlier links on the line hold dots, colons and words of their own.
function withoutUrls(text: string): string {
  return text.replace(BARE_URL, (url) => " ".repeat(url.length))
}

function insideQuotes(before: string): boolean {
  const straight = (before.match(/"/g) ?? []).length
  const open = (before.match(/[“«]/g) ?? []).length
  const close = (before.match(/[”»]/g) ?? []).length
  return straight % 2 === 1 || open > close
}

function words(text: string): string[] {
  return text.toLowerCase().replace(/[^a-z0-9'\s-]/g, " ").split(/\s+/).filter((word) => word !== "")
}

// "see https://…", "per [the ticket](…)", "as in …": a reference, not a link the agent made.
function isReference(prefix: string): boolean {
  const before = withoutUrls(prefix)
  const all = words(before)
  const last = all.at(-1)
  if (last !== undefined && REFERENCE_WORDS.has(last)) return true
  if (all.length >= 2 && all.at(-2) === "as" && last === "in") return true
  const breaks = [...before.matchAll(CLAUSE_BREAK)]
  const clause = words(breaks.length === 0 ? before : before.slice((breaks.at(-1)?.index ?? 0) + 1))
  return clause.some((word, index) => REFERENCE_WORDS.has(word) || (word === "as" && clause[index + 1] === "in"))
}

function hasMadeVerb(line: string): boolean {
  for (const match of line.matchAll(MADE_VERBS)) {
    if (!NEGATION.test(line.slice(0, match.index ?? 0))) return true
  }
  return false
}

function labelOf(kind: LinkKind, short: string, title: string, line: string): string {
  if (kind === "slack") {
    const channel = /^#([a-z][a-z0-9_-]*)/i.exec(title) ?? SLACK_CHANNEL.exec(line)
    return channel === null ? short : cutEnd(`Slack #${channel[1]}`, MAX_SHORT_LABEL)
  }
  if (DOC_KINDS.has(kind) && title !== "" && !GENERIC_TITLES.has(title.toLowerCase()) && !/^https?:\/\//i.test(title)) {
    return cutEnd(`Doc: ${title.replace(/\s+/g, " ")}`, MAX_SHORT_LABEL)
  }
  return short
}

export interface FindOptions {
  // PR links the agent's own PR chip shows: they count without a verb.
  shownPrs?: readonly string[]
}

// The links a reply says the agent made: a "made" verb on the same line, not in code, quotes or tables, and of a known shape.
export function findMadeLinks(text: string, options: FindOptions = {}): MadeLink[] {
  const shownKeys = new Set((options.shownPrs ?? []).flatMap((url) => linkInfo(url)?.key ?? []))
  const made: MadeLink[] = []
  const seen = new Set<string>()
  let fence: string | null = null
  for (const raw of text.split(/\r?\n/)) {
    const opened = FENCE.exec(raw)
    if (opened !== null) {
      const marker = opened[1]
      if (fence === null) fence = marker
      else if (marker[0] === fence[0] && marker.length >= fence.length) fence = null
      continue
    }
    if (fence !== null || QUOTE.test(raw) || isTableRow(raw) || isIndentedCode(raw)) continue
    const line = withoutInlineCode(raw)
    const verb = hasMadeVerb(withoutUrls(line))
    for (const candidate of candidates(line)) {
      const url = checkLinkUrl(candidate.url)
      const info = url === null ? null : linkInfo(url)
      if (url === null || info === null || info.key === null || seen.has(info.key)) continue
      const before = line.slice(0, candidate.start)
      if (insideQuotes(before) || isReference(before)) continue
      if (!verb && !(info.kind === "pr" && shownKeys.has(info.key))) continue
      seen.add(info.key)
      made.push({ url, key: info.key, kind: info.kind, label: labelOf(info.kind, info.short, candidate.title, line), repo: info.repo })
    }
  }
  return made
}
