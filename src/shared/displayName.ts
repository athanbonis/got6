export const MAX_DISPLAY_NAME_CHARS = 40

const CONTROL_OR_BREAK = /[\p{Cc}\p{Zl}\p{Zp}\p{Cs}]/u
// Bidi overrides and zero-width characters can hide a name or flip the text around it; ZWNJ and ZWJ stay for scripts and emoji.
const INVISIBLE_FORMAT = /(?![\u200C\u200D])\p{Cf}/u
const VISIBLE = /[\p{L}\p{N}\p{P}\p{S}]/u
// Braille blank and Hangul fillers are letters or symbols that render as blank space.
const BLANK_FILLERS = /[\u2800\u3164\u115F\u1160\uFFA0]/gu

// The trimmed name, or null when it is empty, too long, has nothing visible, or has control, format or line break characters.
export function checkDisplayName(raw: string): string | null {
  const name = raw.trim()
  const length = Array.from(name).length
  if (length === 0 || length > MAX_DISPLAY_NAME_CHARS) return null
  if (CONTROL_OR_BREAK.test(name) || INVISIBLE_FORMAT.test(name) || !VISIBLE.test(name.replace(BLANK_FILLERS, ""))) return null
  return name
}
