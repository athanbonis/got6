// A group or space emoji: none ("") or exactly one emoji, joined and flag sequences included.
export const MAX_EMOJI = 16

export type EmojiCheck = { ok: true; emoji: string } | { ok: false; error: "bad_emoji" }

const CONTROL = /[\p{Cc}\p{Zl}\p{Zp}]/u
const PICTOGRAPH = /\p{Extended_Pictographic}|\p{Emoji_Presentation}/u
const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" })

export function checkEmoji(raw: unknown): EmojiCheck {
  if (typeof raw !== "string" || CONTROL.test(raw)) return { ok: false, error: "bad_emoji" }
  const emoji = raw.trim()
  if (emoji === "") return { ok: true, emoji }
  if (emoji.length > MAX_EMOJI || [...graphemes.segment(emoji)].length !== 1 || !PICTOGRAPH.test(emoji)) return { ok: false, error: "bad_emoji" }
  return { ok: true, emoji }
}
