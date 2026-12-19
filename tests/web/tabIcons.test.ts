import { readFileSync } from "node:fs"
import { describe, expect, test } from "vitest"

// The root tsconfig has no JSX, so these read the sources instead of rendering them.
const read = (file: string) => readFileSync(new URL(`../../web/src/${file}`, import.meta.url), "utf8")

describe("Lead button icon", () => {
  const icons = read("TabIcons.tsx")
  const nav = read("ShellNav.tsx")

  test("the glyph is our own inline SVG drawn in currentColor", () => {
    expect(icons).toContain("export function LeadIcon")
    expect(icons.match(/<svg/g)).toHaveLength(1)
    expect(icons).toContain('stroke="currentColor"')
    expect(icons).toContain('aria-hidden="true"')
    expect(icons).not.toMatch(/#[0-9a-f]{3,6}\b|rgb\(/i)
  })

  test("the Lead glyph is the shell, drawn from the shared shape module, not its own paths", () => {
    expect(icons).toContain('from "./shell/shellPaths.js"')
    expect(icons).toContain("shellPaths(")
  })

  test("no stock icon set is imported", () => {
    for (const source of [icons, nav]) expect(source).not.toMatch(/from "(lucide|react-icons|@heroicons|@radix-ui\/react-icons|feather)/)
    expect(nav).toContain('from "./TabIcons.js"')
  })

  test("the Lead button is named", () => {
    expect(nav).toContain('aria-label="Back to Lead"')
  })
})
