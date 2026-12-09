import { isCodeLike } from "./autocompleteTokens.js"
import { bestMatch, type Lookup } from "./autocompleteMatch.js"

// The word the caret ends, with an optional @ or # in front.
export interface CaretWord {
  start: number
  end: number
  sigil: "" | "@" | "#"
  word: string
  // Nothing but space before it.
  atStart: boolean
}

export interface Ghost {
  // Where the typed word starts and ends (after the sigil).
  from: number
  to: number
  // What follows the caret: the rest of a prefix match, or the whole name for a hump or loose match.
  text: string
  replace: boolean
  name: string
}

const WORD_BEFORE = /(^|[\s(`"'])([@#]?)([A-Za-z0-9_.\-/]*)$/

// Only at the end of a word with no selection; null when the caret is elsewhere.
export function caretWord(value: string, start: number, end: number): CaretWord | null {
  if (start !== end) return null
  if (start < value.length && /[A-Za-z0-9_]/.test(value[start])) return null
  const match = WORD_BEFORE.exec(value.slice(0, start))
  if (match === null) return null
  const sigil = match[2] as CaretWord["sigil"]
  const word = match[3]
  const wordStart = start - sigil.length - word.length
  return { start: wordStart, end: start, sigil, word, atStart: value.slice(0, wordStart).trim() === "" }
}

const MIN_WORD = 3
const MAX_WORD = 60

// A word worth finishing: code-like, a name with a trailing dot, an all-caps hump query, or a capitalised word inside a sentence.
function worthFinishing(word: string, atStart: boolean): "code" | "cap" | null {
  // "reviewer-" or "Customer." (a separator just typed) counts when the part before it is a word.
  if (isCodeLike(word) || (/[._\-/]$/.test(word) && /^[A-Za-z0-9_]{3,}/.test(word)) || /^[A-Z]{3,}$/.test(word)) return "code"
  return /^[A-Z][a-z]{3,}$/.test(word) && !atStart ? "cap" : null
}

// The grey text for what is typed, or null: prose, a short word, a selection, or nothing that fits.
// An "@" at the very start belongs to the mention list, so it is left alone here.
export function ghostFor(value: string, start: number, end: number, lookup: Lookup): Ghost | null {
  // Grey text is drawn over what follows the caret, so it only shows at the end of a line.
  if (end < value.length && value[end] !== "\n") return null
  const at = caretWord(value, start, end)
  if (at === null || at.sigil === "#" || at.word.length < MIN_WORD - (at.sigil === "@" ? 2 : 0) || at.word.length > MAX_WORD) return null
  if (at.sigil === "@") {
    if (at.atStart) return null
    const hit = bestMatch(at.word, lookup, ["agent", "space"])
    return hit !== null && hit.match === "prefix" ? ghostOf(at, hit.entry.text, false) : null
  }
  const kind = worthFinishing(at.word, at.atStart)
  if (kind === null) return null
  const hit = bestMatch(at.word, lookup)
  if (hit === null || (kind === "cap" && hit.match !== "prefix")) return null
  return ghostOf(at, hit.entry.text, hit.match !== "prefix")
}

function ghostOf(at: CaretWord, name: string, replace: boolean): Ghost {
  const from = at.start + at.sigil.length
  return { from, to: at.end, text: replace ? name : name.slice(at.word.length), replace, name }
}

export type GhostKey = "accept" | "dismiss" | null

// Tab takes the suggestion, Esc hides it. Enter never takes it; nothing else is touched, so Tab elsewhere moves focus as before.
export function ghostKey(key: string, mods: { shift: boolean; alt: boolean; ctrl: boolean; meta: boolean }, showing: boolean): GhostKey {
  if (!showing || mods.alt || mods.ctrl || mods.meta) return null
  if (key === "Tab" && !mods.shift) return "accept"
  if (key === "Escape") return "dismiss"
  return null
}
