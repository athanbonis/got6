// A reply in markdown, as it would be said aloud, and split into sentences for speaking one at a time.

const CODE_NOTE = "I put code in the chat."
const TABLE_NOTE = "I put a table in the chat."

function withoutBlocks(markdown: string): string {
  const lines = markdown.replace(/\r\n?/g, "\n").split("\n")
  const out: string[] = []
  let fence: string | null = null
  let inTable = false
  for (const line of lines) {
    const trimmed = line.trim()
    const opener = /^(`{3,}|~{3,})/.exec(trimmed)
    if (fence !== null) {
      if (trimmed.startsWith(fence)) fence = null
      continue
    }
    if (opener) {
      fence = opener[1]
      out.push(CODE_NOTE)
      continue
    }
    const isTableRow = /^\|.*\|$/.test(trimmed)
    if (isTableRow) {
      if (!inTable) out.push(TABLE_NOTE)
      inTable = true
      continue
    }
    inTable = false
    out.push(line)
  }
  return out.join("\n")
}

// Long ids (commit hashes, uuids) are read as their first four characters.
function shortId(match: string): string {
  return /\d/.test(match) && /[a-f]/i.test(match) ? match.slice(0, 4) : match
}

export function spokenText(markdown: string): string {
  const text = withoutBlocks(markdown)
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/<?https?:\/\/[^\s>)]+>?/g, "a link")
    .replace(/`([^`\n]+)`/g, "$1")
    .replace(/^\s{0,3}#{1,6}\s+(.*)$/gm, "$1.")
    .replace(/^\s*>\s?/gm, "")
    .replace(/^\s*(?:[-*+]|\d+[.)])\s+/gm, "")
    .replace(/(\*\*|__)(.+?)\1/g, "$2")
    .replace(/(?<![\w*])[*_](?!\s)([^*_\n]+?)[*_](?![\w*])/g, "$1")
    .replace(/~~(.+?)~~/g, "$1")
    .replace(/\b[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\b/gi, shortId)
    .replace(/\b[0-9a-f]{7,40}\b/gi, shortId)
  // A line that does not end a sentence still pauses: lists and headings become sentences.
  return text
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .map((line) => (/[.!?:;…]["”')]?$/.test(line) ? line : `${line}.`))
    .join(" ")
    .replace(/\.{2}(?!\.)/g, ".")
    .replace(/\s{2,}/g, " ")
    .trim()
}

const ABBREVIATIONS = new Set(["mr", "mrs", "ms", "dr", "st", "vs", "etc", "e.g", "i.e", "approx", "no", "fig", "inc", "ltd", "jr", "sr"])
// A sentence longer than this is split at a comma or a space so one piece stays well under Kokoro's 510 phonemes.
export const MAX_SENTENCE = 300

function splitLong(sentence: string): string[] {
  const parts: string[] = []
  let rest = sentence
  while (rest.length > MAX_SENTENCE) {
    const window = rest.slice(0, MAX_SENTENCE)
    const cut = Math.max(window.lastIndexOf(", "), window.lastIndexOf("; "), window.lastIndexOf(": "))
    const at = cut > MAX_SENTENCE / 3 ? cut + 1 : window.lastIndexOf(" ") > 0 ? window.lastIndexOf(" ") : MAX_SENTENCE
    parts.push(rest.slice(0, at).trim())
    rest = rest.slice(at).trim()
  }
  if (rest.length > 0) parts.push(rest)
  return parts
}

export function splitSentences(text: string): string[] {
  const sentences: string[] = []
  let start = 0
  const ends = /[.!?…]+["”')]*(?=\s+|$)/g
  for (const match of text.matchAll(ends)) {
    const end = (match.index ?? 0) + match[0].length
    const before = text.slice(start, match.index).split(/\s+/).at(-1)?.toLowerCase() ?? ""
    if (match[0] === "." && (ABBREVIATIONS.has(before) || /^[a-z]$/i.test(before))) continue
    sentences.push(text.slice(start, end).trim())
    start = end
  }
  sentences.push(text.slice(start).trim())
  return sentences.filter((sentence) => /[A-Za-z0-9]/.test(sentence)).flatMap(splitLong)
}
