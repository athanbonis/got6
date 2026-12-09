import type { TextEdit } from "./composeFormat.js"
import { SHORTCODES, shortcodeEmoji, type Shortcode } from "./emojiShortcodes.js"
import { liveSpans } from "./liveFormat.js"

// The ":name" being typed just before the caret.
export interface EmojiQuery {
  start: number
  end: number
  query: string
}

// The typed text a conversion replaced, so the caret can go back after it when the browser undoes it.
export interface EmojiUndo {
  before: string
  caret: number
}

export interface EmojiConversion {
  edit: TextEdit
  undo: EmojiUndo
}

const MAX_MATCHES = 8
const SMILEYS: ReadonlyArray<[string, string]> = [
  [":)", "🙂"],
  [":D", "😄"],
  [";)", "😉"],
  [":(", "🙁"],
  ["<3", "❤️"],
  [":P", "😛"],
]
const NAME_CHAR = /[a-z0-9_+-]/i
// A colon right after one of these is part of a word, a time or a path, not a shortcode.
const GLUED = /[\p{L}\p{N}:/._-]/u
const URL_WORD = /[a-z][a-z0-9+.-]*:\/\/|^www\./i

function inCode(text: string, index: number): boolean {
  const lineStart = text.lastIndexOf("\n", index - 1) + 1
  // An unclosed backtick on the line means the code is still being typed.
  if ((text.slice(lineStart, index).match(/`/g) ?? []).length % 2 === 1) return true
  let offset = 0
  for (const span of liveSpans(text)) {
    if (index < offset + span.text.length) return span.styles.some((style) => style === "code" || style === "fence" || style === "url" || style === "link")
    offset += span.text.length
  }
  return false
}

function inUrlWord(text: string, start: number, end: number): boolean {
  const before = text.slice(0, start)
  const wordStart = Math.max(before.lastIndexOf(" "), before.lastIndexOf("\n"), before.lastIndexOf("\t")) + 1
  return URL_WORD.test(text.slice(wordStart, end))
}

function plainSpot(text: string, start: number, end: number): boolean {
  return !inCode(text, start) && !inUrlWord(text, start, end)
}

// The ":name" ending at `end`, or null when the colon is glued to something before it.
function nameBefore(text: string, end: number): EmojiQuery | null {
  let start = end
  while (start > 0 && NAME_CHAR.test(text[start - 1])) start--
  if (start === 0 || text[start - 1] !== ":") return null
  const colon = start - 1
  if (colon > 0 && GLUED.test(text[colon - 1])) return null
  return { start: colon, end, query: text.slice(start, end) }
}

export function emojiQuery(text: string, caret: number): EmojiQuery | null {
  if (caret < text.length && NAME_CHAR.test(text[caret])) return null
  const found = nameBefore(text, caret)
  if (found === null || found.query.length < 2) return null
  if (!/[a-z]/i.test(found.query) && !/^[+-]/.test(found.query)) return null
  return plainSpot(text, found.start, found.end) ? found : null
}

function rank(name: string, query: string): number {
  if (name === query) return 0
  if (name.startsWith(query)) return 1
  if (name.includes(`_${query}`)) return 2
  return name.includes(query) ? 3 : -1
}

export function emojiMatches(query: string): Shortcode[] {
  const lower = query.toLowerCase()
  const ranked = SHORTCODES.map((entry, order) => ({ entry, order, rank: rank(entry.name, lower) }))
    .filter((item) => item.rank >= 0)
    .sort((a, b) => a.rank - b.rank || a.order - b.order)
  const seen = new Set<string>()
  const matches: Shortcode[] = []
  for (const { entry } of ranked) {
    if (seen.has(entry.emoji)) continue
    seen.add(entry.emoji)
    matches.push(entry)
    if (matches.length === MAX_MATCHES) break
  }
  return matches
}

export function emojiPickEdit(query: EmojiQuery, emoji: string): TextEdit {
  const caret = query.start + emoji.length
  return { start: query.start, end: query.end, text: emoji, selectionStart: caret, selectionEnd: caret }
}

// The one character just typed before the caret, or null when the change was anything else.
function typedChar(before: string, after: string, caret: number): string | null {
  if (after.length !== before.length + 1 || caret < 1 || caret > after.length) return null
  if (after.slice(0, caret - 1) !== before.slice(0, caret - 1) || after.slice(caret) !== before.slice(caret - 1)) return null
  return after[caret - 1]
}

function conversion(after: string, start: number, end: number, emoji: string, caretAfter: number): EmojiConversion {
  const original = after.slice(start, end)
  const shift = emoji.length - original.length
  const caret = caretAfter + shift
  const edit: TextEdit = { start, end, text: emoji, selectionStart: caret, selectionEnd: caret }
  return { edit, undo: { before: after, caret: caretAfter } }
}

// A ":name:" or a smiley plus space just completed by typing; never touches anything else.
export function typedConversion(before: string, after: string, caret: number): EmojiConversion | null {
  const char = typedChar(before, after, caret)
  if (char === ":") {
    const found = nameBefore(after, caret - 1)
    const emoji = found === null ? null : shortcodeEmoji(found.query)
    if (found === null || emoji === null || !plainSpot(after, found.start, caret)) return null
    return conversion(after, found.start, caret, emoji, caret)
  }
  if (char !== " ") return null
  const end = caret - 1
  for (const [smiley, emoji] of SMILEYS) {
    const start = end - smiley.length
    if (start < 0 || after.slice(start, end) !== smiley) continue
    if (start > 0 && !/\s/.test(after[start - 1])) return null
    return plainSpot(after, start, end) ? conversion(after, start, end, emoji, caret) : null
  }
  return null
}

// Where the caret goes when the box holds the text from before the conversion again (Ctrl+Z), else null.
export function undoneCaret(undo: EmojiUndo, value: string): number | null {
  return value === undo.before ? undo.caret : null
}
