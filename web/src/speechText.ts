import { withoutHidden } from "../../src/shared/hiddenText.js"
import { spokenText, splitSentences } from "../../src/shared/spokenText.js"
import { sayVoiceWords } from "../../src/shared/voiceWords.js"

// A lead reply as the sentences a voice reads: no code, tables, links or emoji; tool words respelled.
export function replySentences(text: string): string[] {
  const plain = withoutHidden(text).replace(/\p{Extended_Pictographic}[\u{1F3FB}-\u{1F3FF}️‍]*/gu, "")
  return splitSentences(sayVoiceWords(spokenText(plain)))
}

// Kokoro makes a long sentence in one go, so the next piece waits for all of it. Long sentences are cut at a comma,
// semicolon or colon near the middle; each piece stays at least MIN_PIECE characters, so the voice does not chop.
export const LONG_PIECE = 120
const MIN_PIECE = 40

function cutLong(sentence: string): string[] {
  if (sentence.length <= LONG_PIECE) return [sentence]
  const middle = sentence.length / 2
  let best = -1
  for (const match of sentence.matchAll(/[,;:] /g)) {
    const at = (match.index ?? 0) + 1
    if (at < MIN_PIECE || sentence.length - at < MIN_PIECE) continue
    if (best < 0 || Math.abs(at - middle) < Math.abs(best - middle)) best = at
  }
  if (best < 0) return [sentence]
  return [...cutLong(sentence.slice(0, best).trim()), ...cutLong(sentence.slice(best).trim())]
}

export function kokoroPieces(sentences: readonly string[]): string[] {
  return sentences.flatMap(cutLong)
}

const SCRIPTS: readonly [RegExp, string][] = [
  [/\p{Script=Greek}/gu, "el"],
  [/\p{Script=Cyrillic}/gu, "ru"],
  [/\p{Script=Arabic}/gu, "ar"],
  [/\p{Script=Hebrew}/gu, "he"],
  [/\p{Script=Han}/gu, "zh"],
  [/[\p{Script=Hiragana}\p{Script=Katakana}]/gu, "ja"],
  [/\p{Script=Hangul}/gu, "ko"],
  [/\p{Script=Devanagari}/gu, "hi"],
  [/\p{Script=Thai}/gu, "th"],
]

// The language of a reply written mostly in a non-Latin script, or null for Latin text (read as English by Kokoro).
// Kokoro is English only; for these Got6 picks a browser voice of that language.
export function scriptLanguage(text: string): string | null {
  const letters = (text.match(/\p{L}/gu) ?? []).length
  if (letters === 0) return null
  for (const [pattern, language] of SCRIPTS) if ((text.match(pattern) ?? []).length / letters > 0.3) return language
  return null
}
