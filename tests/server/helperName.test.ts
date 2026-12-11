import { expect, test } from "vitest"
import { helperName, MAX_HELPER_NAME } from "../../src/server/engine/helperName.js"

test("a helper is named by its task, as one short plain line", () => {
  expect(helperName("  Find  API\nendpoints ", "Explore")).toBe("Find API endpoints")
  expect(helperName("Fix\u0007 the\u001b[31m tests‮", "x")).toBe("Fix the [31m tests")
})

test("falls back to the type when there is no usable task", () => {
  expect(helperName(undefined, "general-purpose")).toBe("general-purpose")
  expect(helperName(5, "Explore")).toBe("Explore")
  expect(helperName(" \n\t", "Plan")).toBe("Plan")
  expect(helperName("", "")).toBe("")
})

test("a long name is cut to the limit, without splitting a character", () => {
  const long = helperName("a".repeat(200), "x")
  expect(MAX_HELPER_NAME).toBe(60)
  expect(long).toHaveLength(60)
  expect(long.endsWith("…")).toBe(true)
  const emoji = helperName("😀".repeat(70), "x")
  expect(Array.from(emoji)).toHaveLength(60)
  expect(emoji.endsWith("😀…")).toBe(true)
})
