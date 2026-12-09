// Characters that can hide or reorder what the owner reads: controls (but newline and tab), bidi marks and overrides,
// zero-width and invisible fillers (soft hyphen, Hangul fillers, the Mongolian vowel separator), interlinear annotation
// marks, tag characters, the byte order mark and variation selectors except U+FE0F, which emoji such as ❤️ need.
export const HIDDEN_CHARS = /[\u0000-\u0008\u000B-\u001F\u007F-\u009F­͏؜ᅟᅠ᠎​-‏‪-‮⁠-⁤⁦-⁩ㅤ︀-︎﻿ﾠ￹-￻\u{E0000}-\u{E007F}]/gu

const ZWJ = "‍"
// An emoji, maybe with a skin tone or U+FE0F, right before a joiner.
const EMOJI_BEFORE = /\p{Extended_Pictographic}[\u{1F3FB}-\u{1F3FF}️]?$/u
const EMOJI_AFTER = /^\p{Extended_Pictographic}/u

// A joiner between two emoji (👨‍👩‍👧) is part of the emoji, not hidden text.
function joinsEmoji(text: string, offset: number): boolean {
  return EMOJI_BEFORE.test(text.slice(Math.max(0, offset - 5), offset)) && EMOJI_AFTER.test(text.slice(offset + 1, offset + 3))
}

// Each hidden character shown as [U+XXXX], so nothing is hidden; for text the owner must judge (Allow / Deny cards).
export function visibleText(text: string): string {
  return text.replace(/\r\n/g, "\n").replace(HIDDEN_CHARS, (char) => `[U+${char.codePointAt(0)?.toString(16).toUpperCase().padStart(4, "0")}]`)
}

// Hidden characters dropped; newlines, tabs and emoji kept.
export function withoutHidden(text: string): string {
  return text.replace(/\r\n?/g, "\n").replace(HIDDEN_CHARS, (char, offset: number, whole: string) => (char === ZWJ && joinsEmoji(whole, offset) ? char : ""))
}
