import { readFileSync } from "node:fs"
import path from "node:path"
import { expect, test } from "vitest"

// In a narrow window the Decisions deck keeps the same 16px side gap as the Lead box below it.
const css = readFileSync(path.resolve("web/src/decisionDeck.css"), "utf8")

function rule(selector: string): string {
  const start = css.indexOf(`${selector} {`)
  if (start < 0) throw new Error(`no rule for ${selector}`)
  return css.slice(start, css.indexOf("}", start))
}

test("the deck leaves a 16px gap on each side when the pane is narrow", () => {
  expect(rule(".deck")).toMatch(/width:\s*calc\(100% - 32px\)/)
  expect(rule(".deck")).toMatch(/max-width:\s*var\(--lead-col/)
  expect(rule(".deck")).toMatch(/margin:[^;]*auto/)
})
