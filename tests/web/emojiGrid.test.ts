import { expect, test } from "vitest"
import { checkEmoji } from "../../src/shared/emoji.js"
import { EMOJI_CHOICES, EMOJI_COLUMNS, emojiGridStep, isEmojiChoice } from "../../web/src/emojiGrid.js"

test("the curated set is 40 distinct, valid emojis", () => {
  expect(EMOJI_CHOICES.length).toBe(40)
  expect(new Set(EMOJI_CHOICES).size).toBe(EMOJI_CHOICES.length)
  for (const emoji of EMOJI_CHOICES) expect(checkEmoji(emoji)).toEqual({ ok: true, emoji })
  expect(isEmojiChoice(EMOJI_CHOICES[3])).toBe(true)
  expect(isEmojiChoice("🦄")).toBe(false)
  expect(isEmojiChoice("")).toBe(false)
})

test("arrows move through the grid and stop at its edges", () => {
  const step = (from: number, key: string) => emojiGridStep(from, key, 40, 8)
  expect(step(0, "ArrowRight")).toBe(1)
  expect(step(7, "ArrowRight")).toBe(8)
  expect(step(39, "ArrowRight")).toBe(39)
  expect(step(0, "ArrowLeft")).toBe(0)
  expect(step(8, "ArrowLeft")).toBe(7)
  expect(step(3, "ArrowDown")).toBe(11)
  expect(step(35, "ArrowDown")).toBe(35)
  expect(step(11, "ArrowUp")).toBe(3)
  expect(step(3, "ArrowUp")).toBe(3)
  expect(step(13, "Home")).toBe(8)
  expect(step(13, "End")).toBe(15)
  expect(step(13, "Enter")).toBeNull()
})

test("a short last row: down from above it goes to its last cell", () => {
  expect(emojiGridStep(6, "ArrowDown", 10, 8)).toBe(9)
  expect(emojiGridStep(9, "End", 10, 8)).toBe(9)
  expect(EMOJI_COLUMNS).toBe(8)
})
