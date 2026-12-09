import { expect, test } from "vitest"
import { formatWorked } from "../../web/src/format.js"

test("formatWorked reads like a person would say it", () => {
  expect(formatWorked(30_000)).toBe("under a minute")
  expect(formatWorked(4 * 60_000 + 59_000)).toBe("4 min")
  expect(formatWorked(87 * 60_000)).toBe("1 h 27 min")
  expect(formatWorked(120 * 60_000)).toBe("2 h")
})
