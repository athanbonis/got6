// Makes an over-long notebook fit: the sections a fresh session needs most stay whole, the others are shortened, and
// every cut shows a mark. Pure text.

export const CUT_MARK = "[cut to fit]"

const KNOWN = /^(goals?|decisions?|open questions?|current state|owner('s|’s)? preferences?|links?)\b/i
const KEPT = /^(current state|owner('s|’s)? preferences?|links?)\b/i

// Every shortened section keeps at least this much (or all of it, when shorter), so its heading survives.
const MIN_SECTION = 80
// The others may claim at most this share before the sections to keep get theirs.
const MAX_OTHERS_FLOOR = 1 / 4
const GAP = "\n\n"
// A heading that is bold text only counts as deeper than any # heading.
const BOLD_LEVEL = 7

interface Section {
  text: string
  keep: boolean
}

// The fence a line opens, or null.
function fenceOf(line: string): string | null {
  return /^ {0,3}(`{3,}(?=[^`]*$)|~{3,})/.exec(line)?.[1] ?? null
}

function closes(line: string, fence: string): boolean {
  const run = /^ {0,3}(`{3,}|~{3,})\s*$/.exec(line)?.[1]
  return run !== undefined && run[0] === fence[0] && run.length >= fence.length
}

// The fence still open at the end of the text, or null.
function openFence(text: string): string | null {
  let open: string | null = null
  for (const line of text.split("\n")) {
    if (open === null) open = fenceOf(line)
    else if (closes(line, open)) open = null
  }
  return open
}

// A # heading of any level, or a known name in bold on its own line. The title comes without marks, numbers or emoji.
function headingOf(line: string): { level: number; title: string } | null {
  const plain = (title: string): string => title.replace(/^[^\p{L}]+/u, "").trim()
  const hash = /^ {0,3}(#{1,6})\s+(.+)$/.exec(line)
  if (hash) return { level: hash[1].length, title: plain(hash[2]) }
  const bold = /^ {0,3}(?:\*\*|__)(.+?)(?:\*\*|__):?\s*$/.exec(line)
  const title = bold ? plain(bold[1]) : ""
  return KNOWN.test(title) ? { level: BOLD_LEVEL, title } : null
}

// Lines that are headings, leaving out those inside a closed code fence. A fence that never closes is not one, so it
// cannot swallow the sections after it.
function headings(lines: readonly string[]): Map<number, { level: number; title: string }> {
  const found = new Map<number, { level: number; title: string }>()
  for (let index = 0; index < lines.length; index++) {
    const fence = fenceOf(lines[index])
    if (fence !== null) {
      const end = lines.findIndex((line, at) => at > index && closes(line, fence))
      if (end !== -1) index = end
      continue
    }
    const heading = headingOf(lines[index])
    if (heading) found.set(index, heading)
  }
  return found
}

// A section runs to the next heading of its level or above, or to the next known one; a section to keep holds all its
// deeper headings. A title above the known headings is a section of its own.
function sectionsOf(text: string): Section[] {
  const lines = text.split("\n")
  const marks = headings(lines)
  const sections: { lines: string[]; keep: boolean; level: number; known: boolean }[] = [{ lines: [], keep: false, level: 0, known: false }]
  lines.forEach((line, index) => {
    const heading = marks.get(index)
    const now = sections[sections.length - 1]
    if (heading) {
      const known = KNOWN.test(heading.title)
      const inside = heading.level > now.level && (now.keep || (now.known && !known))
      if (!inside) {
        sections.push({ lines: [line], keep: KEPT.test(heading.title), level: heading.level, known })
        return
      }
    }
    now.lines.push(line)
  })
  return sections.map((section) => ({ text: section.lines.join("\n").trimEnd(), keep: section.keep })).filter((section) => section.text.trim() !== "")
}

// At most `room` characters, never half a surrogate pair.
function head(text: string, room: number): string {
  const end = Math.max(0, room)
  const last = text.charCodeAt(end - 1)
  return text.slice(0, last >= 0xd800 && last <= 0xdbff ? end - 1 : end).trimEnd()
}

// The start of the text and the mark, together at most `room`. A code fence cut open is closed again.
function cut(text: string, room: number): string {
  if (text.length <= room) return text
  for (let spare = 0; ; ) {
    const body = head(text, room - CUT_MARK.length - 1 - spare)
    const fence = openFence(body)
    const close = fence === null ? "" : `\n${fence}`
    if (close.length <= spare) return `${body}${close}\n${CUT_MARK}`
    spare = close.length
  }
}

// The cap that shares `room` fairly: short ones stay whole and leave the rest to the long ones.
function fairCap(lengths: readonly number[], room: number): number {
  let left = room
  const sorted = [...lengths].sort((a, b) => a - b)
  for (let index = 0; index < sorted.length; index++) {
    const share = Math.floor(left / (sorted.length - index))
    if (sorted[index] > share) return share
    left -= sorted[index]
  }
  return Infinity
}

const total = (lengths: readonly number[]): number => lengths.reduce((sum, length) => sum + length, 0)
const floorOf = (sections: readonly Section[]): number => total(sections.map((section) => Math.min(section.text.length, MIN_SECTION)))
const others = (sections: readonly Section[]): Section[] => sections.filter((section) => !section.keep)

// Neighbours that are not kept become one section.
function merged(sections: readonly Section[]): Section[] {
  const out: Section[] = []
  for (const section of sections) {
    const last = out.at(-1)
    if (last && !last.keep && !section.keep) last.text += `${GAP}${section.text}`
    else out.push({ ...section })
  }
  return out
}

// The text names at least one of the notebook's sections.
export function hasNotebookHeading(text: string): boolean {
  return [...headings(text.split("\n")).values()].some((heading) => KNOWN.test(heading.title))
}

// The text itself when it fits; otherwise at most `limit` characters, marks included.
export function fitNotebook(text: string, limit: number): { text: string; cut: boolean } {
  if (text.length <= limit) return { text, cut: false }
  let sections = sectionsOf(text.replace(/\r\n/g, "\n"))
  // Too many small ones to keep a line of each.
  if (floorOf(others(sections)) > limit * MAX_OTHERS_FLOOR) sections = merged(sections)
  const room = limit - GAP.length * (sections.length - 1)
  const kept = sections.filter((section) => section.keep).map((section) => section.text.length)
  const keptCap = fairCap(kept, room - floorOf(others(sections)))
  const otherCap = fairCap(others(sections).map((section) => section.text.length), room - total(kept.map((length) => Math.min(length, keptCap))))
  // Hundreds of sections: no fair share is worth reading, so keep the start.
  if (Math.min(keptCap, otherCap) < MIN_SECTION) return { text: cut(text, limit), cut: true }
  const fitted = sections.map((section) => cut(section.text, section.keep ? keptCap : otherCap)).join(GAP)
  return { text: fitted, cut: true }
}
