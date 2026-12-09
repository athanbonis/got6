import { describe, expect, test } from "vitest"
import { GALLERY, GALLERY_CREDITS, GALLERY_IDS } from "../../src/shared/galleryThemes.js"
import { ALL_THEME_IDS, contrastFailures, CREDITS, THEME_IDS, themeById, validateTokens } from "../../src/shared/themes.js"

describe("gallery themes", () => {
  test("are the agreed palettes", () => {
    expect(GALLERY_IDS).toEqual(["nord", "everforest-dark", "everforest-light", "rose-pine", "rose-pine-dawn", "kanagawa", "matte-black", "midnight", "forest", "paper", "ocean", "mono"])
  })

  test("ids are unique and do not clash with built-in ones", () => {
    expect(new Set(ALL_THEME_IDS).size).toBe(ALL_THEME_IDS.length)
    expect(ALL_THEME_IDS).toEqual([...THEME_IDS, ...GALLERY_IDS])
  })

  test.each(GALLERY.map((theme) => [theme.name, theme] as const))("%s is valid data and passes AA", (_name, theme) => {
    expect(validateTokens(theme.tokens)).toEqual(theme.tokens)
    expect(contrastFailures(theme.tokens)).toEqual([])
    expect(theme.builtinCss).toBe(false)
  })

  test("themeById finds gallery themes", () => {
    expect(themeById("nord")?.name).toBe("Nord")
  })

  test("every third-party palette has a credit and Got6's own have none", () => {
    const keys = CREDITS.map((credit) => credit.key)
    for (const theme of GALLERY) if (theme.credit !== null) expect(keys).toContain(theme.credit)
    expect(GALLERY.filter((theme) => theme.credit === null).map((theme) => theme.id)).toEqual(["matte-black", "midnight", "forest", "paper", "ocean", "mono"])
    for (const credit of GALLERY_CREDITS) expect(CREDITS).toContainEqual(credit)
  })
})
