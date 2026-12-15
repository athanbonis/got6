import { readFileSync } from "node:fs"
import path from "node:path"
import { expect, test } from "vitest"

// Lead character mode cards: the Beta tag is a separate small pill, and the cards wrap in a narrow column.
// These rules live in settingsV2.css.
const css = readFileSync(path.resolve("web/src/settingsV2.css"), "utf8")

function rule(selector: string): string {
  const start = css.indexOf(`${selector} {`)
  if (start < 0) throw new Error(`no rule for ${selector}`)
  return css.slice(start, css.indexOf("}", start))
}

test("the Beta tag on a mode card has a gap, a pill border and the amber Beta colour", () => {
  const tag = rule(".settings-page .mode .tag")
  expect(tag).toMatch(/margin-left:\s*6px/)
  expect(tag).toMatch(/border:\s*1px solid/)
  expect(tag).toMatch(/color:\s*var\(--warn-text\)/)
})

test("mode cards never force the section wider than its column", () => {
  expect(rule(".settings-page .modes")).toMatch(/minmax\(min\(150px, 100%\), 1fr\)/)
  expect(rule(".settings-page .modes-wrap")).toMatch(/min-width:\s*0/)
})
