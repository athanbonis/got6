import { readFileSync } from "node:fs"
import path from "node:path"
import { expect, test } from "vitest"

// Connections layout: padded card, coloured pills, one block per agent on narrow screens.
// Line endings are normalised: a Windows checkout with core.autocrlf has CRLF.
const readCss = (): string => readFileSync(path.resolve("web/src/settingsV2.css"), "utf8").replace(/\r\n/g, "\n")
const css = readCss()

function rule(selector: string): string {
  const start = css.indexOf(`${selector} {`)
  if (start < 0) throw new Error(`no rule for ${selector}`)
  return css.slice(start, css.indexOf("}", start))
}

test("the Connections card is padded", () => {
  expect(rule(".settings-page .connections")).toMatch(/padding:\s*12px 14px/)
})

test("pills never wrap and each state has its own colour", () => {
  expect(rule(".settings-page .conn-pill")).toMatch(/white-space:\s*nowrap/)
  for (const state of ["available", "needs_sign_in", "not_available"]) {
    expect(rule(`.settings-page .conn-pill.${state}`)).toMatch(/background:/)
  }
})

test("narrow screens show one block per agent", () => {
  const start = css.indexOf("@media (max-width: 640px) {\n  .settings-page .connections-table")
  expect(start).toBeGreaterThan(0)
  const block = css.slice(start)
  expect(block).toMatch(/connections-table tr[^{]*,?[^{]*\{[^}]*\}/)
  expect(block).toMatch(/\.connections-table, [^{]*td \{ display: block;/)
  expect(block).toMatch(/thead \{ display: none;/)
  expect(block).toMatch(/\.conn-src \{ display: inline;/)
})

test("on narrow screens a pill keeps its own width, not the whole column", () => {
  const css = readCss()
  expect(css).toMatch(/\.connections-table td \.conn-pill \{ justify-self: start; \}/)
})

// "Not available" is information, not a warning.
test("Not available is muted grey, not the orange needs colour", () => {
  const pill = rule(".settings-page .conn-pill.not_available")
  expect(pill).toMatch(/color:\s*var\(--muted\)/)
  expect(pill).not.toMatch(/needs/)
})
