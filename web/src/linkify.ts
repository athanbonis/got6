import { findPaths } from "./localPaths.js"

// posix marks a /home/... style path, which only a non-Windows server can open.
export type Piece = { kind: "text"; text: string } | { kind: "link"; url: string } | { kind: "path"; path: string; posix: boolean }

// A plain character class, so matching stays linear; "_" may precede a URL (bold markers).
const URL_PATTERN = /(?<![A-Za-z0-9])https?:\/\/[^\s<>"`]+/gi
const SCHEME_LENGTH = /^https?:\/\//i
const TRAILING = new Set([".", ",", ";", ":", "!", "?", "…", "*", "_"])
const OPENER_OF: Record<string, string> = { ")": "(", "]": "[", "”": "“", "’": "‘" }
const SAME_QUOTE = "'"
const ELLIPSIS = "…"

function push(pieces: Piece[], piece: Piece): void {
  const last = pieces.at(-1)
  if (piece.kind === "text" && last?.kind === "text") last.text += piece.text
  else if (piece.kind !== "text" || piece.text) pieces.push(piece)
}

function countChars(text: string): Map<string, number> {
  const counts = new Map<string, number>()
  for (const char of text) counts.set(char, (counts.get(char) ?? 0) + 1)
  return counts
}

// Where the link ends once trailing punctuation that the URL did not open is left out.
function linkEnd(candidate: string): number {
  const counts = countChars(candidate)
  const count = (char: string): number => counts.get(char) ?? 0
  let end = candidate.length
  while (end > 0) {
    const char = candidate[end - 1]
    const opener = OPENER_OF[char]
    if (TRAILING.has(char)) end--
    else if (opener !== undefined && count(char) > count(opener)) {
      counts.set(char, count(char) - 1)
      end--
    } else if (char === SAME_QUOTE && count(char) % 2 === 1) {
      counts.set(char, count(char) - 1)
      end--
    } else break
  }
  return end
}

// Text between URLs, with absolute local paths split out; atEnd as for tokens.
function pushPaths(pieces: Piece[], text: string, cutAtEnd: boolean): void {
  let last = 0
  for (const match of findPaths(text, linkEnd)) {
    if (cutAtEnd && match.end === text.length) break
    push(pieces, { kind: "text", text: text.slice(last, match.start) })
    push(pieces, { kind: "path", path: text.slice(match.start, match.end), posix: match.posix })
    last = match.end
  }
  push(pieces, { kind: "text", text: text.slice(last) })
}

// With cutAtEnd, a URL or path whose raw match runs to the end of the text may be truncated, so it stays text.
function tokens(text: string, cutAtEnd: boolean): Piece[] {
  const pieces: Piece[] = []
  let last = 0
  for (const match of text.matchAll(URL_PATTERN)) {
    const start = match.index
    if (cutAtEnd && start + match[0].length === text.length) break
    const url = match[0].slice(0, linkEnd(match[0]))
    const scheme = SCHEME_LENGTH.exec(url)?.[0].length ?? url.length
    if (url.length <= scheme) continue
    pushPaths(pieces, text.slice(last, start), false)
    push(pieces, { kind: "link", url })
    last = start + url.length
  }
  pushPaths(pieces, text.slice(last), cutAtEnd)
  return pieces
}

export function linkify(text: string): Piece[] {
  return tokens(text, false)
}

export function safeHref(url: string): string | null {
  try {
    const protocol = new URL(url).protocol
    return protocol === "http:" || protocol === "https:" ? url : null
  } catch {
    return null
  }
}

// A preview cut with "…" may end inside a URL; that URL stays text so no href is broken.
export function previewPieces(preview: string): Piece[] {
  if (!preview.endsWith(ELLIPSIS)) return linkify(preview)
  const pieces = tokens(preview.slice(0, -ELLIPSIS.length), true)
  push(pieces, { kind: "text", text: ELLIPSIS })
  return pieces
}
