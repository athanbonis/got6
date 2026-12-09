import { describe, expect, test } from "vitest"
import { AA, contrastFailures, contrastRatio, CREDITS, FONTS, THEME_IDS, THEMES, themeById, themeVars, validateTokens } from "../../src/shared/themes.js"

const tokyo = themeById("tokyo-night")?.tokens

describe("built-in themes", () => {
  test("are the six agreed ones", () => {
    expect(THEME_IDS).toEqual(["light", "dark", "catppuccin-mocha", "catppuccin-latte", "tokyo-night", "high-contrast"])
  })

  test.each(THEMES.map((theme) => [theme.name, theme] as const))("%s passes WCAG AA for text and accent buttons", (_name, theme) => {
    expect(contrastFailures(theme.tokens)).toEqual([])
    expect(contrastRatio(theme.tokens.text, theme.tokens.bg)).toBeGreaterThanOrEqual(AA)
    expect(contrastRatio(theme.tokens.muted, theme.tokens.panel)).toBeGreaterThanOrEqual(AA)
    expect(contrastRatio(theme.tokens.accentInk, theme.tokens.accent)).toBeGreaterThanOrEqual(AA)
  })

  test.each(THEMES.map((theme) => [theme.name, theme] as const))("%s is valid data", (_name, theme) => {
    expect(validateTokens(theme.tokens)).toEqual(theme.tokens)
  })

  test("every credit a theme names exists", () => {
    for (const theme of THEMES) if (theme.credit !== null) expect(CREDITS.map((credit) => credit.key)).toContain(theme.credit)
  })

  test("themeVars gives only custom properties with plain values", () => {
    for (const theme of THEMES) {
      for (const [name, value] of Object.entries(themeVars(theme.tokens))) {
        expect(name).toMatch(/^--[a-z0-9-]+$/)
        expect(value).toMatch(/^(#[0-9a-f]{6}|\d+px|[A-Za-z0-9 ,"'-]+)$/)
      }
    }
  })
})

describe("contrast", () => {
  test("black on white is 21", () => {
    expect(contrastRatio("#000000", "#ffffff")).toBeCloseTo(21, 5)
  })
  test("a weak pair is reported", () => {
    expect(tokyo).toBeDefined()
    if (tokyo === undefined) return
    expect(contrastFailures({ ...tokyo, muted: "#333333" }).map((failure) => failure.pair)).toContain("muted on bg")
  })
})

describe("validateTokens", () => {
  test("rejects non-hex colours, css and urls", () => {
    for (const bad of ["red", "#fff", "#GGGGGG", "url(x)", "#ffffff; background:red", 5, null]) {
      expect(validateTokens({ ...tokyo, bg: bad })).toBeNull()
    }
  })
  test("rejects bad radius, unknown font and a bad scheme", () => {
    expect(validateTokens({ ...tokyo, radius: -1 })).toBeNull()
    expect(validateTokens({ ...tokyo, radius: 99 })).toBeNull()
    expect(validateTokens({ ...tokyo, radius: 4.5 })).toBeNull()
    expect(validateTokens({ ...tokyo, font: "Comic Sans" })).toBeNull()
    expect(validateTokens({ ...tokyo, scheme: "sepia" })).toBeNull()
  })
  test("rejects a missing colour and non-objects", () => {
    expect(validateTokens({ ...tokyo, accent: undefined })).toBeNull()
    expect(validateTokens("x")).toBeNull()
    expect(validateTokens([])).toBeNull()
  })
  test("fonts are an allowlist", () => {
    expect(Object.keys(FONTS)).toEqual(["ui", "serif"])
  })
})

test("each credit names its licence and points at the full text shipped in third-party/", () => {
  for (const credit of CREDITS) expect(credit.text).toMatch(/License.*Full text: third-party\/[\w.-]+-LICENSE\.txt\.$/)
  expect(CREDITS.find((credit) => credit.key === "tokyo-night")?.text).toContain("Apache License, Version 2.0")
})
