import { expect, test } from "vitest"
import { codeFromInput, HOME_SCREEN_HINT, showsHomeScreenHint } from "../../web/src/homeScreen.js"

test("the code field takes a typed code, a spaced one and a whole pairing link", () => {
  expect(codeFromInput("abcd2345")).toBe("ABCD2345")
  expect(codeFromInput(" ABCD 2345 ")).toBe("ABCD2345")
  expect(codeFromInput("https://desk.example.ts.net/pair#ABCD2345")).toBe("ABCD2345")
  expect(codeFromInput("http://192.168.1.4:7777/#pair=ABCD2345")).toBe("ABCD2345")
  expect(codeFromInput("https://example.com/other")).toBe("")
  expect(codeFromInput("://")).toBe("")
})

test("the Home Screen hint shows only in a phone's browser tab", () => {
  expect(showsHomeScreenHint({ onHost: false, handheld: true, standalone: false })).toBe(true)
  expect(showsHomeScreenHint({ onHost: false, handheld: true, standalone: true })).toBe(false)
  expect(showsHomeScreenHint({ onHost: true, handheld: true, standalone: false })).toBe(false)
  expect(showsHomeScreenHint({ onHost: false, handheld: false, standalone: false })).toBe(false)
  expect(HOME_SCREEN_HINT).toContain("Add to Home Screen")
})
