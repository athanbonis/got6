export interface ChangelogGroup {
  title: string
  lines: string[]
}

export interface ChangelogSection {
  // "Unreleased" or "v1.2.3".
  title: string
  // YYYY-MM-DD, or null.
  date: string | null
  groups: ChangelogGroup[]
}

const SECTION = /^##\s+(.+?)\s*$/
const GROUP = /^###\s+(.+?)\s*$/
const BULLET = /^\s*[-*]\s+(.+?)\s*$/
const VERSION_HEADING = /^(v\d+\.\d+\.\d+)\s+-\s+(\d{4}-\d{2}-\d{2})$/

// Sections in file order (newest first by convention) with their groups and bullet lines. Anything else is ignored.
export function parseChangelog(text: string): ChangelogSection[] {
  const sections: ChangelogSection[] = []
  let group: ChangelogGroup | null = null
  for (const line of text.split(/\r?\n/)) {
    const heading = line.startsWith("###") ? null : SECTION.exec(line)
    if (heading?.[1] !== undefined) {
      const versioned = VERSION_HEADING.exec(heading[1])
      sections.push({ title: versioned?.[1] ?? heading[1], date: versioned?.[2] ?? null, groups: [] })
      group = null
      continue
    }
    const current = sections[sections.length - 1]
    if (!current) continue
    const groupHeading = GROUP.exec(line)
    if (groupHeading?.[1] !== undefined) {
      group = { title: groupHeading[1], lines: [] }
      current.groups.push(group)
      continue
    }
    const bullet = BULLET.exec(line)
    if (bullet?.[1] !== undefined && group) group.lines.push(bullet[1])
  }
  return sections.map((section) => ({ ...section, groups: section.groups.filter((entry) => entry.lines.length > 0) }))
}

// The raw text under "## <version>" up to the next "## ", trimmed; null when there is no such section or it is empty.
export function changelogSectionText(text: string, version: string): string | null {
  const lines = text.split(/\r?\n/)
  const start = lines.findIndex((line) => {
    if (!line.startsWith("## ")) return false
    const title = line.slice(3).trim()
    return title === version || title.startsWith(`${version} `)
  })
  if (start < 0) return null
  const rest = lines.slice(start + 1)
  const end = rest.findIndex((line) => line.startsWith("## "))
  const body = (end < 0 ? rest : rest.slice(0, end)).join("\n").trim()
  return body === "" ? null : body
}

export interface InlinePiece {
  code: boolean
  text: string
  // Set only for a [text](url) link whose url is http or https.
  href?: string
  bold?: boolean
}

// `code`, [text](url) and **bold**, in one pass. Links keep the text but drop a url that is not http(s).
const INLINE = /`([^`]+)`|\[([^\]]+)\]\(([^)\s]+)\)|\*\*([^*]+)\*\*/g

export function safeHref(url: string): string | null {
  try {
    const parsed = new URL(url)
    return parsed.protocol === "http:" || parsed.protocol === "https:" ? parsed.href : null
  } catch {
    return null
  }
}

// Splits a line into plain, code, link and bold pieces. Everything else, HTML included, stays text.
export function inlinePieces(line: string): InlinePiece[] {
  const pieces: InlinePiece[] = []
  let last = 0
  for (const match of line.matchAll(INLINE)) {
    if (match.index > last) pieces.push({ code: false, text: line.slice(last, match.index) })
    if (match[1] !== undefined) pieces.push({ code: true, text: match[1] })
    else if (match[2] !== undefined) {
      const href = safeHref(match[3] ?? "")
      pieces.push(href === null ? { code: false, text: match[2] } : { code: false, text: match[2], href })
    } else pieces.push({ code: false, text: match[4] ?? "", bold: true })
    last = match.index + match[0].length
  }
  if (last < line.length) pieces.push({ code: false, text: line.slice(last) })
  return pieces
}
