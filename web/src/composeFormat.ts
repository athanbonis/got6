import { isFencedSelection, toggleFence } from "./codeFence.js"

export type InlineStyle = "bold" | "italic" | "strike" | "code"
export type ListStyle = "bullet" | "numbered"
export type FormatStyle = InlineStyle | ListStyle | "link"

// Replace value[start, end) with text, then select [selectionStart, selectionEnd) in the new value.
export interface TextEdit {
  start: number
  end: number
  text: string
  selectionStart: number
  selectionEnd: number
}

export interface Selection {
  start: number
  end: number
}

export interface FormatKey {
  key: string
  code?: string
  ctrlKey: boolean
  metaKey: boolean
  altKey: boolean
  shiftKey: boolean
}

export const MARKERS: Readonly<Record<InlineStyle, string>> = { bold: "**", italic: "_", strike: "~~", code: "`" }
const LIST_LINE = /^(\s*)(?:([-*])|(\d+)\.) /

export function applyEdit(value: string, edit: TextEdit): string {
  return value.slice(0, edit.start) + edit.text + value.slice(edit.end)
}

function lineStart(value: string, index: number): number {
  return value.lastIndexOf("\n", index - 1) + 1
}

function lineEnd(value: string, index: number): number {
  const end = value.indexOf("\n", index)
  return end === -1 ? value.length : end
}

// The marker pair on this line that holds [from, to], as offsets into the line.
function enclosingPair(line: string, marker: string, from: number, to: number): [number, number] | null {
  let open = line.indexOf(marker)
  while (open !== -1) {
    const close = line.indexOf(marker, open + marker.length)
    if (close === -1) return null
    if (open + marker.length <= from && to <= close) return [open, close]
    open = line.indexOf(marker, close + marker.length)
  }
  return null
}

function isWrapped(text: string, marker: string): boolean {
  return text.length > marker.length * 2 && text.startsWith(marker) && text.endsWith(marker)
}

function unwrapPair(value: string, base: number, pair: [number, number], marker: string, selection: Selection): TextEdit {
  const start = base + pair[0]
  const end = base + pair[1] + marker.length
  const inner = value.slice(start + marker.length, end - marker.length)
  const shift = (index: number): number => Math.min(Math.max(index - marker.length, start), start + inner.length)
  return { start, end, text: inner, selectionStart: shift(selection.start), selectionEnd: shift(selection.end) }
}

function wrapLine(line: string, marker: string): string {
  const lead = line.length - line.trimStart().length
  const body = line.trim()
  if (body === "") return line
  return `${line.slice(0, lead)}${marker}${body}${marker}${line.slice(lead + body.length)}`
}

function unwrapLine(line: string, marker: string): string {
  const lead = line.length - line.trimStart().length
  const body = line.trim()
  if (!isWrapped(body, marker)) return line
  return `${line.slice(0, lead)}${body.slice(marker.length, -marker.length)}${line.slice(lead + body.length)}`
}

function toggleLines(value: string, selection: Selection, marker: string): TextEdit {
  const { start, end } = selection
  const lines = value.slice(start, end).split("\n")
  const filled = lines.filter((line) => line.trim() !== "")
  const off = filled.length > 0 && filled.every((line) => isWrapped(line.trim(), marker))
  const text = lines.map((line) => (off ? unwrapLine(line, marker) : wrapLine(line, marker))).join("\n")
  return { start, end, text, selectionStart: start, selectionEnd: start + text.length }
}

// Wraps the selection in the style's markers, or takes them off when it is already wrapped.
export function toggleInline(value: string, selection: Selection, style: InlineStyle): TextEdit {
  const marker = MARKERS[style]
  const { start, end } = selection
  const selected = value.slice(start, end)
  if (selected.includes("\n")) return style === "code" ? toggleFence(value, selection) : toggleLines(value, selection, marker)
  const base = lineStart(value, start)
  const line = value.slice(base, lineEnd(value, start))
  const pair = enclosingPair(line, marker, start - base, end - base)
  if (pair !== null) return unwrapPair(value, base, pair, marker, selection)
  if (isWrapped(selected, marker)) {
    const inner = selected.slice(marker.length, -marker.length)
    return { start, end, text: inner, selectionStart: start, selectionEnd: start + inner.length }
  }
  // Spaces around a selected word stay outside the markers.
  const lead = selected.length - selected.trimStart().length
  const body = selected.trim()
  const from = start + lead
  const to = from + body.length
  return { start: from, end: to, text: `${marker}${body}${marker}`, selectionStart: from + marker.length, selectionEnd: to + marker.length }
}

function listPrefix(style: ListStyle, index: number): string {
  return style === "bullet" ? "- " : `${index + 1}. `
}

function listKind(line: string): ListStyle | null {
  const match = LIST_LINE.exec(line)
  if (match === null) return null
  return match[2] === undefined ? "numbered" : "bullet"
}

function withoutPrefix(line: string): string {
  const match = LIST_LINE.exec(line)
  return match === null ? line : match[1] + line.slice(match[0].length)
}

// The lines the selection touches; a selection ending at a line start leaves that line out.
function touchedLines(value: string, selection: Selection): Selection {
  const last = selection.end > selection.start && value[selection.end - 1] === "\n" ? selection.end - 1 : selection.end
  return { start: lineStart(value, selection.start), end: lineEnd(value, Math.max(last, selection.start)) }
}

// Makes each touched line a list item, or plain again when they all already are this kind.
export function toggleList(value: string, selection: Selection, style: ListStyle): TextEdit {
  const range = touchedLines(value, selection)
  const lines = value.slice(range.start, range.end).split("\n")
  const filled = lines.filter((line) => line.trim() !== "")
  const off = filled.length > 0 && filled.every((line) => listKind(line) === style)
  let count = 0
  const next = lines.map((line) => {
    if (off) return withoutPrefix(line)
    if (line.trim() === "" && lines.length > 1) return line
    return listPrefix(style, count++) + withoutPrefix(line).trimStart()
  })
  const text = next.join("\n")
  if (selection.start === selection.end && lines.length === 1) {
    const caret = Math.max(range.start, selection.start + text.length - (range.end - range.start))
    return { start: range.start, end: range.end, text, selectionStart: caret, selectionEnd: caret }
  }
  return { start: range.start, end: range.end, text, selectionStart: range.start, selectionEnd: range.start + text.length }
}

// What Enter does on a list line: a new item, or ending the list on an empty one. Null means Enter is not about lists.
export function continueList(value: string, selection: Selection): TextEdit | null {
  const base = lineStart(value, selection.start)
  if (selection.end > lineEnd(value, selection.start)) return null
  const line = value.slice(base, lineEnd(value, selection.start))
  const match = LIST_LINE.exec(line)
  if (match === null || selection.start < base + match[0].length) return null
  if (line.slice(match[0].length).trim() === "") {
    const end = base + line.length
    return { start: base, end, text: "", selectionStart: base, selectionEnd: base }
  }
  const prefix = match[3] === undefined ? `${match[1]}${match[2]} ` : `${match[1]}${Number(match[3]) + 1}. `
  const text = `\n${prefix}`
  const caret = selection.start + text.length
  return { start: selection.start, end: selection.end, text, selectionStart: caret, selectionEnd: caret }
}

// Styles the selection or caret sits in, for the toolbar's pressed state.
export function activeStyles(value: string, selection: Selection): Set<FormatStyle> {
  const active = new Set<FormatStyle>()
  const selected = value.slice(selection.start, selection.end)
  const base = lineStart(value, selection.start)
  const line = value.slice(base, lineEnd(value, selection.start))
  for (const style of ["bold", "italic", "strike", "code"] as const) {
    const marker = MARKERS[style]
    if (style === "code" && selected.includes("\n")) {
      if (isFencedSelection(value, selection)) active.add(style)
    } else if (selected.includes("\n")) {
      const filled = selected.split("\n").filter((part) => part.trim() !== "")
      if (filled.length > 0 && filled.every((part) => isWrapped(part.trim(), marker))) active.add(style)
    } else if (isWrapped(selected, marker) || enclosingPair(line, marker, selection.start - base, selection.end - base) !== null) {
      active.add(style)
    }
  }
  const range = touchedLines(value, selection)
  const lines = value.slice(range.start, range.end).split("\n").filter((part) => part.trim() !== "")
  for (const style of ["bullet", "numbered"] as const) {
    if (lines.length > 0 && lines.every((part) => listKind(part) === style)) active.add(style)
  }
  return active
}

const DIGIT_LISTS: Readonly<Record<string, ListStyle>> = { Digit8: "bullet", Digit7: "numbered" }

// Ctrl+B, Ctrl+I, Ctrl+Shift+X, Ctrl+E, Ctrl+K, Ctrl+Shift+8 and Ctrl+Shift+7 (Cmd on a Mac).
export function formatForKey(input: FormatKey): FormatStyle | null {
  if (!(input.ctrlKey || input.metaKey) || input.altKey) return null
  const key = input.key.toLowerCase()
  if (!input.shiftKey) {
    if (key === "b") return "bold"
    if (key === "i") return "italic"
    if (key === "e") return "code"
    if (key === "k") return "link"
    return null
  }
  if (key === "x") return "strike"
  return DIGIT_LISTS[input.code ?? ""] ?? null
}

const HTTPS_URL = /^https:\/\/\S+$/
const URL_HOLDER = "https://"

// Ctrl+K: the selection becomes a link's text with "https://" selected for the address;
// a selected https address becomes the address, with the caret in the empty text.
export function linkEdit(value: string, selection: Selection): TextEdit {
  const selected = value.slice(selection.start, selection.end)
  if (HTTPS_URL.test(selected.trim())) {
    const text = `[](${selected.trim()})`
    return { start: selection.start, end: selection.end, text, selectionStart: selection.start + 1, selectionEnd: selection.start + 1 }
  }
  const label = selected.includes("\n") || selected.trim() === "" ? "link" : selected
  const text = `[${label}](${URL_HOLDER})`
  const at = selection.start + label.length + 3
  return { start: selection.start, end: selection.end, text, selectionStart: at, selectionEnd: at + URL_HOLDER.length }
}

export function formatEdit(value: string, selection: Selection, style: FormatStyle): TextEdit {
  if (style === "link") return linkEdit(value, selection)
  return style === "bullet" || style === "numbered" ? toggleList(value, selection, style) : toggleInline(value, selection, style)
}
