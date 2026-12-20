import { expect, test } from "vitest"
import { allAnswered, ALL_ANSWERED_MS, cardsMaxHeight, cardsShown, shellRoom, SWIPE_MIN, swipeStep } from "../../web/src/leadShell/leadShellCards.js"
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
  expect(leadStatusLine([space], 0, 3)).toBe("3 decisions waiting")
  expect(leadStatusLine([space], 0, 1)).toBe("1 decision waiting")
  expect(leadStatusLine([space], 0, 0)).toBe("1 space needs you")
  expect(leadStatusLine([space], 0)).toBe("1 space needs you")
})
