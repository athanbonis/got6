import { expect, test } from "vitest"
import { mixColors, workingTint } from "../../web/src/shell/shellTint.js"

test("the tint follows the working weight and breathes within a small range", () => {
  expect(workingTint(0, 1)).toBe(0)
  expect(workingTint(1, -1)).toBeCloseTo(0.39)
  expect(workingTint(1, 1)).toBeCloseTo(0.65)
  expect(workingTint(1, 0)).toBeCloseTo(0.52)
})

test("mixColors blends rgb and color(srgb) values", () => {
  expect(mixColors("rgb(0, 0, 0)", "rgb(100, 200, 50)", 0.5)).toBe("rgb(50, 100, 25)")
  expect(mixColors("rgb(0, 0, 0)", "color(srgb 1 1 1)", 1)).toBe("rgb(255, 255, 255)")
  expect(mixColors("rgb(0, 0, 0)", "oklch(1 0 0)", 0.5)).toBe("oklch(1 0 0)")
})
