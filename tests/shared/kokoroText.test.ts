import { expect, test } from "vitest"
import { normalizeText, numberWords, ordinalWords } from "../../src/shared/kokoroText.js"

test("numberWords reads whole numbers", () => {
  expect(numberWords("0")).toBe("zero")
  expect(numberWords("7")).toBe("seven")
  expect(numberWords("42")).toBe("forty two")
  expect(numberWords("100")).toBe("one hundred")
  expect(numberWords("1205")).toBe("one thousand two hundred five")
  expect(numberWords("3000000")).toBe("three million")
  expect(numberWords("007")).toBe("zero zero seven")
  expect(numberWords("x1")).toBe("x1")
})

test("ordinalWords", () => {
  expect(ordinalWords("1")).toBe("first")
  expect(ordinalWords("2")).toBe("second")
  expect(ordinalWords("12")).toBe("twelfth")
  expect(ordinalWords("20")).toBe("twentieth")
  expect(ordinalWords("21")).toBe("twenty first")
  expect(ordinalWords("100")).toBe("one hundredth")
})

test("normalizeText: quotes, titles, times, years, money, decimals, ranges", () => {
  expect(normalizeText("“Hi” ‘there’")).toBe(`"Hi" 'there'`)
  expect(normalizeText("Dr. Smith and Mr. Jones")).toBe("Doctor Smith and Mister Jones")
  expect(normalizeText("at 10:30 or 9:05 or 4:00")).toBe("at 10 30 or 9 oh 5 or 4 o'clock")
  expect(normalizeText("in 1999 and the 1980s")).toBe("in 19 99 and the 19 80s")
  expect(normalizeText("$4.50 and £1 and $1,000")).toBe("4 dollars and 50 cents and 1 pound and 1000 dollars")
  expect(normalizeText("3.14")).toBe("3 point 1 4")
  expect(normalizeText("pages 5-10")).toBe("pages 5 to 10")
  expect(normalizeText("  a \t b  ")).toBe("a b")
})

test("normalizeText keeps parentheses (Kokoro reads them as pauses)", () => {
  expect(normalizeText("a (b) c")).toBe("a (b) c")
})
