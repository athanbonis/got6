import type { PastedRange } from "../../src/shared/pastedText.js"
import type { Selection, TextEdit } from "./composeFormat.js"

export const PASTE_CHARS = 1500
export const PASTE_LINES = 30

// A placeholder in the message box; the id names the full text kept aside.
const TOKEN = /\[Pasted text #(\d+) · [^\]\n]*\]/g

export interface PasteToken {
  id: number
  start: number
  end: number
}

export type PastedSegment = { kind: "text"; text: string } | { kind: "paste"; text: string }

// The box turns \r\n into \n on a normal paste; a kept paste does the same.
export function normalizePaste(text: string): string {
  return text.replace(/\r\n?/g, "\n")
}

export function lineCount(text: string): number {
  if (text === "") return 0
  const lines = text.split("\n").length
  return text.endsWith("\n") ? lines - 1 : lines
}

export function isLongPaste(text: string): boolean {
  const normal = normalizePaste(text)
  return normal.length > PASTE_CHARS || lineCount(normal) > PASTE_LINES
}

function sizeOf(text: string): string {
  const lines = lineCount(text)
  if (lines > 1) return `${lines.toLocaleString("en-US")} lines`
  return `${text.length.toLocaleString("en-US")} characters`
}

export function pasteLabel(text: string): string {
  return `Pasted text · ${sizeOf(text)}`
}

export function pasteToken(id: number, text: string): string {
  return `[Pasted text #${id} · ${sizeOf(text)}]`
}

// Placeholders whose text is still kept; anything else, and a copy of one already seen, is plain typed text.
export function pasteTokens(value: string, known: (id: number) => boolean): PasteToken[] {
  const found: PasteToken[] = []
  for (const match of value.matchAll(TOKEN)) {
    const id = Number(match[1])
    if (known(id) && !found.some((token) => token.id === id)) found.push({ id, start: match.index, end: match.index + match[0].length })
  }
  return found
}

// The text the agent gets: each placeholder swapped for its paste, once, in place.
export function expandPastes(value: string, lookup: (id: number) => string | undefined): { text: string; pastes: PastedRange[] } {
  let text = ""
  let from = 0
  const pastes: PastedRange[] = []
  for (const token of pasteTokens(value, (id) => lookup(id) !== undefined)) {
    const paste = lookup(token.id) ?? ""
    text += value.slice(from, token.start)
    pastes.push({ start: text.length, end: text.length + paste.length })
    text += paste
    from = token.end
  }
  text += value.slice(from)
  return { text, pastes: pastes.filter((range) => range.end > range.start) }
}

// Backspace or Delete next to a placeholder takes the whole of it, so it never half-breaks.
export function tokenDeleteEdit(value: string, selection: Selection, key: string, known: (id: number) => boolean): TextEdit | null {
  if (selection.start !== selection.end || (key !== "Backspace" && key !== "Delete")) return null
  const caret = selection.start
  const token = pasteTokens(value, known).find((candidate) => (key === "Backspace" ? candidate.start < caret && caret <= candidate.end : candidate.start <= caret && caret < candidate.end))
  if (token === undefined) return null
  return { start: token.start, end: token.end, text: "", selectionStart: token.start, selectionEnd: token.start }
}

// A sent message split around its pastes, for the chat to fold them.
export function pastedSegments(text: string, ranges: readonly PastedRange[] | undefined): PastedSegment[] {
  const segments: PastedSegment[] = []
  let from = 0
  for (const range of ranges ?? []) {
    if (range.start < from || range.end > text.length) continue
    if (range.start > from) segments.push({ kind: "text", text: text.slice(from, range.start) })
    segments.push({ kind: "paste", text: text.slice(range.start, range.end) })
    from = range.end
  }
  if (from < text.length || segments.length === 0) segments.push({ kind: "text", text: text.slice(from) })
  return segments
}
