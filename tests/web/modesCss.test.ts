import { readFileSync } from "node:fs"
import path from "node:path"
import { expect, test } from "vitest"

// Lead character mode cards: the Beta tag is a separate small pill, and the cards wrap in a narrow column.
// The welcome flow loads settingsV2.css but not settings.css, so these rules must live in settingsV2.css.
const css = readFileSync(path.resolve("web/src/settingsV2.css"), "utf8")

function rule(selector: string): string {
  const start = css.indexOf(`${selector} {`)
  if (start < 0) throw new Error(`no rule for ${selector}`)
  return css.slice(start, css.indexOf("}", start))
}

test("the Beta tag on a mode card has a gap, a pill border and the amber Beta colour", () => {
  const tag = rule(":is(.settings-page, .setup-picks) .mode .tag")
  expect(tag).toMatch(/margin-left:\s*6px/)
  expect(tag).toMatch(/border:\s*1px solid/)
  expect(tag).toMatch(/color:\s*var\(--warn-text\)/)
})

test("mode cards never force the section wider than its column", () => {
  expect(rule(":is(.settings-page, .setup-picks) .modes")).toMatch(/minmax\(min\(150px, 100%\), 1fr\)/)
  expect(rule(":is(.settings-page, .setup-picks) .modes-wrap")).toMatch(/min-width:\s*0/)
})

test("Beta tags in the welcome flow get the same pill", () => {
  expect(css).toMatch(/\.setup-frame \.tag, :is\(\.settings-page, \.setup-picks\) \.mode \.tag \{/)
})
