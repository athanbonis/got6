import { expect, test } from "vitest"
import { checkEmoji } from "../../src/shared/emoji.js"

test("an empty value means no emoji", () => {
  expect(checkEmoji("")).toEqual({ ok: true, emoji: "" })
  expect(checkEmoji("   ")).toEqual({ ok: true, emoji: "" })
})

test("one emoji is kept, trimmed, including joined and flag sequences", () => {
  expect(checkEmoji(" 🚀 ")).toEqual({ ok: true, emoji: "🚀" })
  for (const emoji of ["👩‍💻", "🇬🇷", "❤️", "👍🏽", "🏳️‍🌈"]) expect(checkEmoji(emoji)).toEqual({ ok: true, emoji })
})

test("text, two emojis, controls and odd types are refused", () => {
  for (const raw of ["a", "1", "#", "🚀🚀", "🚀 x", "x🚀", "\n", "🚀\n", null, 5, undefined, ["🚀"]]) {
    expect(checkEmoji(raw)).toEqual({ ok: false, error: "bad_emoji" })
  }
})

test("an overly long grapheme is refused", () => {
  expect(checkEmoji(`🚀${"\u{fe0f}".repeat(20)}`)).toEqual({ ok: false, error: "bad_emoji" })
})
