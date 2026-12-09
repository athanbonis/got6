import { describe, expect, test } from "vitest"
import { applyPaste, checkCustomTheme, checkThemeName, fixHint, isCustomThemeId, MAX_THEME_NAME, parsePastedColours } from "../../src/shared/customThemes.js"
import { checkSettingValue } from "../../src/shared/got6Settings.js"
import { contrastChecks, contrastFailures, themeById, type ThemeTokens } from "../../src/shared/themes.js"

function midnight(): ThemeTokens {
  const found = themeById("midnight")
  if (found === null) throw new Error("midnight is missing")
  return found.tokens
}
const base = midnight()

describe("parsePastedColours", () => {
  test("keeps only hex colours, in order, lower case", () => {
    expect(parsePastedColours("#AABBCC, #123 and red, rgb(1,2,3) #0f0f0f")).toEqual(["#aabbcc", "#112233", "#0f0f0f"])
  })
  test("reads a CSS or JSON snippet leniently", () => {
    expect(parsePastedColours(':root { --bg: #101010; color: red; --text: "#EEE"; }')).toEqual(["#101010", "#eeeeee"])
    expect(parsePastedColours('{"bg":"#111111","note":"hello","accent":"#22aa22"}')).toEqual(["#111111", "#22aa22"])
  })
  test("drops alpha, and skips words that only look like hex", () => {
    expect(parsePastedColours("#11223344 #abcd #12345 #ggg #deadbeefx")).toEqual(["#112233"])
  })
  test("gives nothing for text with no colours and caps a huge paste", () => {
    expect(parsePastedColours("hello")).toEqual([])
    expect(parsePastedColours("#fff ".repeat(1000)).length).toBe(200)
  })
})

describe("applyPaste", () => {
  test("a plain list fills the colour tokens in order", () => {
    const done = applyPaste(base, "#000001 #000002 #000003")
    expect(done.tokens.bg).toBe("#000001")
    expect(done.tokens.side).toBe("#000002")
    expect(done.tokens.panel).toBe("#000003")
    expect(done.tokens.surface2).toBe(base.surface2)
    expect(done.set).toEqual(["bg", "side", "panel"])
  })
  test("names in a snippet pick the token; the rest fill what is left", () => {
    const done = applyPaste(base, ':root { --text: #fefefe; --accent-ink: #010101; --colour: #020202 }')
    expect(done.tokens.text).toBe("#fefefe")
    expect(done.tokens.accentInk).toBe("#010101")
    expect(done.tokens.bg).toBe("#020202")
  })
  test("aliases and camel or kebab names work", () => {
    const done = applyPaste(base, '{"background":"#0a0a0a","foreground":"#f0f0f0","needsInk":"#111111","surface-2":"#222222"}')
    expect(done.tokens.bg).toBe("#0a0a0a")
    expect(done.tokens.text).toBe("#f0f0f0")
    expect(done.tokens.needsInk).toBe("#111111")
    expect(done.tokens.surface2).toBe("#222222")
  })
  test("extra colours are ignored, the scheme follows the background, nothing else changes", () => {
    const done = applyPaste(base, "#ffffff ".repeat(30))
    expect(done.set.length).toBe(15)
    expect(done.tokens.scheme).toBe("light")
    expect(done.tokens.radius).toBe(base.radius)
    expect(done.tokens.font).toBe(base.font)
  })
  test("no colours leaves the tokens as they were", () => {
    expect(applyPaste(base, "nothing here")).toEqual({ tokens: base, set: [] })
  })
})

describe("fixHint", () => {
  test("is empty for a pass and names a passing colour for a fail", () => {
    const weak = { ...base, muted: "#404a60" }
    const checks = contrastChecks(weak)
    const failing = checks.find((check) => !check.pass)
    expect(failing).toBeDefined()
    if (failing === undefined) return
    const hint = fixHint(weak, failing)
    expect(hint).toMatch(/^Change \w+ to about #[0-9a-f]{6}/)
    const colour = /#[0-9a-f]{6}/.exec(hint)?.[0] ?? ""
    expect(contrastFailures({ ...weak, [failing.fg]: colour }).map((f) => f.pair)).not.toContain(failing.pair)
    const passing = checks.find((check) => check.pass)
    if (passing !== undefined) expect(fixHint(base, passing)).toBe("")
  })
})

describe("names and ids", () => {
  test("names are trimmed, short and plain", () => {
    expect(checkThemeName("  Warm sepia ")).toBe("Warm sepia")
    for (const bad of ["", "   ", "x".repeat(MAX_THEME_NAME + 1), "a\nb", 5, null]) expect(checkThemeName(bad)).toBeNull()
  })
  test("custom ids have a fixed shape", () => {
    expect(isCustomThemeId("custom-0a1b2c3d")).toBe(true)
    for (const bad of ["custom-", "custom-XYZ", "dark", "custom-0a1b2c3d4", "../custom-0a1b2c3d"]) expect(isCustomThemeId(bad)).toBe(false)
  })
})

describe("checkCustomTheme", () => {
  test("accepts a name with valid tokens that pass AA", () => {
    const done = checkCustomTheme({ name: " Mine ", tokens: base })
    expect(done).toEqual({ ok: true, name: "Mine", tokens: base })
  })
  test("refuses keys that are not tokens, at either level", () => {
    expect(checkCustomTheme({ name: "x", tokens: { ...base, css: "body{}" } }).ok).toBe(false)
    expect(checkCustomTheme({ name: "x", tokens: base, css: "body{}" }).ok).toBe(false)
  })
  test("refuses bad colours, radius, fonts and a missing name", () => {
    expect(checkCustomTheme({ name: "x", tokens: { ...base, bg: "url(x)" } }).ok).toBe(false)
    expect(checkCustomTheme({ name: "x", tokens: { ...base, radius: 99 } }).ok).toBe(false)
    expect(checkCustomTheme({ name: "x", tokens: { ...base, font: "Comic Sans" } }).ok).toBe(false)
    expect(checkCustomTheme({ name: "", tokens: base }).ok).toBe(false)
    expect(checkCustomTheme("x").ok).toBe(false)
  })
  test("refuses a theme that fails AA and says which pair", () => {
    const done = checkCustomTheme({ name: "x", tokens: { ...base, muted: "#101828" } })
    expect(done.ok).toBe(false)
    if (!done.ok) expect(done.error).toContain("muted on bg")
  })
})

test("the theme setting accepts a custom id and still refuses other text", () => {
  expect(checkSettingValue("theme", "custom-0123abcd")).toBe("custom-0123abcd")
  expect(checkSettingValue("theme", "custom-nope")).toBeNull()
  expect(checkSettingValue("theme", "nord")).toBe("nord")
})
