import { expect, test } from "vitest"
import { parseTheme, themeAttribute, themeFromUrl } from "../../web/src/theme.js"

test("parseTheme keeps the three known values", () => {
  expect(parseTheme("system")).toBe("system")
  expect(parseTheme("light")).toBe("light")
  expect(parseTheme("dark")).toBe("dark")
})

test("parseTheme treats a missing or unknown value as system", () => {
  expect(parseTheme(null)).toBe("system")
  expect(parseTheme("")).toBe("system")
  expect(parseTheme("Dark")).toBe("system")
  expect(parseTheme("sepia")).toBe("system")
})

test("themeAttribute forces light or dark and leaves system to the OS", () => {
  expect(themeAttribute("light")).toBe("light")
  expect(themeAttribute("dark")).toBe("dark")
  expect(themeAttribute("system")).toBeNull()
})

test("themeFromUrl reads the theme param and drops it, keeping the rest", () => {
  expect(themeFromUrl("http://127.0.0.1:4517/?theme=dark#/space/w1")).toEqual({ theme: "dark", cleanUrl: "/#/space/w1" })
  expect(themeFromUrl("http://127.0.0.1:4517/?a=1&theme=light&b=2")).toEqual({ theme: "light", cleanUrl: "/?a=1&b=2" })
})

test("themeFromUrl drops an unknown theme param without choosing a theme", () => {
  expect(themeFromUrl("http://127.0.0.1:4517/?theme=sepia")).toEqual({ theme: null, cleanUrl: "/" })
})

test("the extra themes are known, an old saved value still loads", () => {
  expect(parseTheme("catppuccin-mocha")).toBe("catppuccin-mocha")
  expect(parseTheme("high-contrast")).toBe("high-contrast")
  expect(themeAttribute("tokyo-night")).toBe("tokyo-night")
})

test("a custom theme id is a theme; a look-alike is not", () => {
  expect(parseTheme("custom-0123abcd")).toBe("custom-0123abcd")
  expect(parseTheme("custom-xyz")).toBe("system")
  expect(parseTheme("custom-0123abcd0")).toBe("system")
})

test("themeFromUrl returns null when there is no theme param", () => {
  expect(themeFromUrl("http://127.0.0.1:4517/#/activity")).toBeNull()
})
