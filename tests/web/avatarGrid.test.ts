import { expect, test } from "vitest"
import { AVATAR_IDS } from "../../src/shared/avatars.js"
import { gridMove, PICKER_CHOICES, startIndex } from "../../web/src/avatarGrid.js"

test("the picker lists every picture and then initials", () => {
  expect(PICKER_CHOICES).toEqual([...AVATAR_IDS, "initials"])
})

test("arrows move within a 5-wide grid of 25 and stop at the edges", () => {
  expect(gridMove(0, "ArrowRight", 25, 5)).toBe(1)
  expect(gridMove(0, "ArrowLeft", 25, 5)).toBe(0)
  expect(gridMove(24, "ArrowRight", 25, 5)).toBe(24)
  expect(gridMove(2, "ArrowDown", 25, 5)).toBe(7)
  expect(gridMove(22, "ArrowDown", 25, 5)).toBe(22)
  expect(gridMove(7, "ArrowUp", 25, 5)).toBe(2)
  expect(gridMove(3, "ArrowUp", 25, 5)).toBe(3)
  expect(gridMove(12, "Home", 25, 5)).toBe(0)
  expect(gridMove(12, "End", 25, 5)).toBe(24)
})

test("a short last row keeps down from leaving the grid", () => {
  expect(gridMove(18, "ArrowDown", 22, 5)).toBe(18)
  expect(gridMove(16, "ArrowDown", 22, 5)).toBe(21)
})

test("other keys are not moves", () => {
  expect(gridMove(3, "Enter", 25, 5)).toBeNull()
  expect(gridMove(3, "a", 25, 5)).toBeNull()
})

test("focus starts on the current choice, else the first cell", () => {
  expect(startIndex(null)).toBe(0)
  expect(startIndex("initials")).toBe(PICKER_CHOICES.length - 1)
  expect(startIndex("owl")).toBe(AVATAR_IDS.indexOf("owl"))
})
