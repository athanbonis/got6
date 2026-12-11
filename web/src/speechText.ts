import { withoutHidden } from "../../src/shared/hiddenText.js"
import { spokenText, splitSentences } from "../../src/shared/spokenText.js"
import { sayVoiceWords } from "../../src/shared/voiceWords.js"

// A lead reply as the sentences a voice reads: no code, tables, links or emoji; tool words respelled.
export function replySentences(text: string): string[] {
  const plain = withoutHidden(text).replace(/\p{Extended_Pictographic}[\u{1F3FB}-\u{1F3FF}️‍]*/gu, "")
  return splitSentences(sayVoiceWords(spokenText(plain)))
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
