import { readFileSync } from "node:fs"
import { describe, expect, test } from "vitest"

// The root tsconfig has no JSX, so these read the sources instead of rendering them.
const read = (file: string) => readFileSync(new URL(`../../web/src/${file}`, import.meta.url), "utf8")

describe("tab bar icons", () => {
  const icons = read("TabIcons.tsx")
  const nav = read("ShellNav.tsx")

  test("both glyphs are our own inline SVG drawn in currentColor", () => {
    expect(icons).toContain("export function LeadIcon")
    expect(icons).toContain("export function SpacesIcon")
    expect(icons.match(/<svg/g)).toHaveLength(2)
    expect(icons).toContain('stroke="currentColor"')
    expect(icons).toContain('aria-hidden="true"')
    expect(icons).not.toMatch(/#[0-9a-f]{3,6}\b|rgb\(/i)
  })

  test("the shell swirl stays a few well-spaced lines, not a blob at 1x", () => {
    const shell = icons.slice(icons.indexOf("const SHELL"), icons.indexOf("const LAYERS"))
    expect(shell.match(/\["M/g)).toHaveLength(3)
  })

  test("no stock icon set is imported", () => {
    for (const source of [icons, nav]) expect(source).not.toMatch(/from "(lucide|react-icons|@heroicons|@radix-ui\/react-icons|feather)/)
    expect(nav).toContain('from "./TabIcons.js"')
  })

  test("the bar keeps its names", () => {
    expect(nav).toContain("aria-label={tabName(")
    expect(nav).toContain('title={place === "bottom" ? entry.label : undefined}')
  })

  test("bottom tabs keep a 44px tap target and no slab", () => {
    const css = read("styles.css")
    const rule = (sel: string) => css.slice(css.indexOf(`\n${sel} {`), css.indexOf("}", css.indexOf(`\n${sel} {`)))
    expect(rule(".shell-nav-bottom .shell-tab")).toContain("min-height: 44px")
    const bar = rule(".shell-nav-bottom")
    expect(bar).not.toContain("background")
    expect(bar).not.toContain("border")
  })
})
