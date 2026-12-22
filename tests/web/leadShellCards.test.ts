import { expect, test } from "vitest"
import { allAnswered, ALL_ANSWERED_MS, calmFit, CARD_CLEAR, cardsMaxHeight, CARDS_SCALE, cardsShown, marksThatFit, shellFit, shellRoom, SWIPE_MIN, swipeStep } from "../../web/src/leadShell/leadShellCards.js"
import { leadStatusLine } from "../../web/src/leadShell/leadShellStatus.js"

test("cards show in the shell view only, and only while some wait", () => {
  expect(cardsShown("shell", 2)).toBe(true)
  expect(cardsShown("shell", 0)).toBe(false)
  expect(cardsShown("chat", 2)).toBe(false)
  expect(cardsShown("exploded", 2)).toBe(false)
})

test("the shell keeps the top part; the card area gets the rest minus the Back button", () => {
  expect(shellRoom(844)).toBe(388)
  expect(cardsMaxHeight(844)).toBe(844 - 388 - 76)
  expect(shellRoom(800)).toBe(368)
  // A short window: the cards keep a readable minimum.
  expect(cardsMaxHeight(400)).toBeGreaterThanOrEqual(180)
  expect(shellRoom(400) + cardsMaxHeight(400) + 76).toBeLessThanOrEqual(400)
  expect(shellRoom(0)).toBe(0)
})

test("swipe left pages forward, right back; small or mostly vertical moves do nothing", () => {
  expect(swipeStep(-80, 5)).toBe(1)
  expect(swipeStep(80, -5)).toBe(-1)
  expect(swipeStep(-(SWIPE_MIN - 1), 0)).toBe(0)
  expect(swipeStep(-60, 50)).toBe(0)
  expect(swipeStep(0, 120)).toBe(0)
})

test("All answered shows when the last card goes in the shell view, and not otherwise", () => {
  expect(allAnswered(1, 0, "shell")).toBe(true)
  expect(allAnswered(2, 1, "shell")).toBe(false)
  expect(allAnswered(0, 0, "shell")).toBe(false)
  expect(allAnswered(1, 0, "chat")).toBe(false)
  expect(ALL_ANSWERED_MS).toBeGreaterThan(1000)
})

test("the status line says how many decisions wait, first; without any it is as before", () => {
  const space = { needs: true, working: 0 } as never
  expect(leadStatusLine([space], 0, 3)).toBe("3 to decide")
  expect(leadStatusLine([space], 0, 1)).toBe("1 to decide")
  expect(leadStatusLine([space], 0, 0)).toBe("1 needs you")
  expect(leadStatusLine([space], 0)).toBe("1 needs you")
})

test("with cards the shell scales down into the room above the top card, with clear project; no cards, no change", () => {
  // Phone: 844 frame, 351 shell box, a 300 px card.
  const phone = shellFit(844, 351, 300, 8)
  expect(phone.scale).toBe(CARDS_SCALE)
  const cardTop = 844 - 76 - 300
  // The scaled box's bottom stays clear of the card.
  expect(844 / 2 + phone.shift + (351 * phone.scale) / 2).toBeLessThanOrEqual(cardTop - CARD_CLEAR)
  expect(844 / 2 + phone.shift - (351 * phone.scale) / 2).toBeGreaterThanOrEqual(8)
  // A card at its tallest (cardsMaxHeight) leaves less room: smaller still, still clear.
  const tall = shellFit(800, 576, cardsMaxHeight(800), 64)
  expect(tall.scale).toBeLessThan(CARDS_SCALE)
  expect(800 / 2 + tall.shift + (576 * tall.scale) / 2).toBeLessThanOrEqual(800 - 76 - cardsMaxHeight(800) - CARD_CLEAR + 1)
  expect(shellFit(844, 351, 0, 8)).toEqual({ scale: 1, shift: 0 })
})

test("a phone with no card or panel gets the smaller drawing; the labelled layers and a wide screen do not", () => {
  expect(calmFit(390, "shell")).toEqual({ scale: 0.68, shift: -20 })
  expect(calmFit(390, "exploded")).toBeNull()
  expect(calmFit(1000, "shell")).toBeNull()
})

test("six marks fit a phone and a narrow window, ten a wide one", () => {
  expect([390, 700, 1000].map(marksThatFit)).toEqual([6, 6, 10])
})
