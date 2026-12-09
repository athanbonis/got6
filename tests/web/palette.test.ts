import { readFileSync } from "node:fs"
import path from "node:path"
import { expect, test } from "vitest"

const css = readFileSync(path.resolve("web/src/styles.css"), "utf8")
const rootBlock = css.slice(css.indexOf(":root {"), css.indexOf("}", css.indexOf(":root {")))

function rawToken(name: string): string {
  const match = new RegExp(`--${name}:\\s*([^;]+);`).exec(rootBlock)
  if (!match?.[1]) throw new Error(`no --${name} in :root`)
  return match[1].trim()
}

// Resolves a token to its light and dark hex values, following var() references.
function token(name: string): { light: string; dark: string } {
  const value = rawToken(name)
  const ref = /^var\(--([\w-]+)\)$/.exec(value)
  if (ref?.[1]) return token(ref[1])
  const pair = /^light-dark\((#[0-9a-f]{6}),\s*(#[0-9a-f]{6})\)$/i.exec(value)
  if (pair?.[1] && pair[2]) return { light: pair[1], dark: pair[2] }
  if (/^#[0-9a-f]{6}$/i.test(value)) return { light: value, dark: value }
  throw new Error(`--${name} is not a colour: ${value}`)
}

function luminance(hex: string): number {
  const n = Number.parseInt(hex.slice(1), 16)
  const [r, g, b] = [n >> 16, (n >> 8) & 255, n & 255].map((c) => {
    const s = c / 255
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * (r ?? 0) + 0.7152 * (g ?? 0) + 0.0722 * (b ?? 0)
}

function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return ((hi ?? 0) + 0.05) / ((lo ?? 0) + 0.05)
}

const SURFACES = ["bg", "side-bg", "side-active", "hover", "panel"]

function expectPair(fg: string, bg: string, min: number): void {
  const f = token(fg)
  const b = token(bg)
  for (const scheme of ["light", "dark"] as const) {
    expect(contrast(f[scheme], b[scheme]), `${fg} on ${bg} (${scheme})`).toBeGreaterThanOrEqual(min)
  }
}

test("text colours read at 4.5:1 on every surface", () => {
  for (const fg of ["text", "muted", "accent", "link", "warn-text", "needs-text", "working-text", "error"]) {
    for (const bg of SURFACES) expectPair(fg, bg, 4.5)
  }
})

test("text on filled colours reads at 4.5:1", () => {
  expectPair("accent-ink", "accent", 4.5)
  expectPair("badge-text", "badge-bg", 4.5)
  expectPair("mention-text", "mention-bg", 4.5)
  expectPair("me-ink", "me-bg", 4.5)
  expectPair("needs-ink", "needs", 4.5)
  expectPair("banner-text", "banner-bg", 4.5)
  expectPair("text", "highlight", 4.5)
  expectPair("text", "code-bg", 4.5)
})

test("diff lines read at 4.5:1 on their added and removed colours", () => {
  for (const bg of ["diff-add-bg", "diff-del-bg"]) {
    expectPair("text", bg, 4.5)
    expectPair("muted", bg, 4.5)
  }
})

test("the focus ring stands out at 3:1", () => {
  for (const bg of SURFACES) expectPair("focus", bg, 3)
})

// Coral is just under 3:1 on white, so its dots get a darker coral ring in light.
test("the needs-you marker stands out at 3:1 in dark, and has a ring in light", () => {
  for (const bg of SURFACES) expect(contrast(token("needs").dark, token(bg).dark), `needs on ${bg} (dark)`).toBeGreaterThanOrEqual(3)
  const ring = /^light-dark\((#[0-9a-f]{6}), transparent\)$/i.exec(rawToken("needs-ring"))?.[1] ?? ""
  for (const bg of SURFACES) expect(contrast(ring, token(bg).light), `needs ring on ${bg} (light)`).toBeGreaterThanOrEqual(3)
  expect(css).toMatch(/\.dot-needs \{[^}]*box-shadow: 0 0 0 1px var\(--needs-ring\)/)
})

function svgColour(svg: string, rule: RegExp): string {
  const found = rule.exec(svg)?.[1]
  if (!found) throw new Error(`no ${rule.source} in favicon.svg`)
  return found
}

test("the logo chevrons stand out at 3:1 on the tile", () => {
  const svg = readFileSync(path.resolve("web/public/favicon.svg"), "utf8")
  const tile = svgColour(svg, /<rect[^>]*fill="(#[0-9a-f]{6})"/i)
  const chevrons = svgColour(svg, /stroke="(#[0-9a-f]{6})"/i)
  expect(contrast(chevrons, tile)).toBeGreaterThanOrEqual(3)
})
