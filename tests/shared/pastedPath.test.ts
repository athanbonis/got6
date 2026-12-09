import { expect, test } from "vitest"
import { cleanPastedPath } from "../../src/shared/pastedPath.js"

test("cleanPastedPath strips surrounding whitespace and one pair of matching quotes", () => {
  expect(cleanPastedPath('"C:\\work\\shop"')).toBe("C:\\work\\shop")
  expect(cleanPastedPath("  'C:\\work\\shop'  ")).toBe("C:\\work\\shop")
  expect(cleanPastedPath(' " C:\\work\\shop " ')).toBe("C:\\work\\shop")
  expect(cleanPastedPath("\t/work/shop\n")).toBe("/work/shop")
})

test("cleanPastedPath leaves unmatched, inner or doubled quotes alone", () => {
  expect(cleanPastedPath('"C:\\work\\shop')).toBe('"C:\\work\\shop')
  expect(cleanPastedPath("\"C:\\work'")).toBe("\"C:\\work'")
  expect(cleanPastedPath("C:\\it's")).toBe("C:\\it's")
  expect(cleanPastedPath('""C:\\x""')).toBe('"C:\\x"')
  expect(cleanPastedPath('"')).toBe('"')
  expect(cleanPastedPath('""')).toBe("")
  expect(cleanPastedPath("")).toBe("")
})
