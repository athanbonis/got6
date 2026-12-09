import { readFileSync } from "node:fs"
import path from "node:path"
import { expect, test } from "vitest"

// The Decisions panel must wrap long URLs and branch names, not scroll sideways.
const css = readFileSync(path.resolve("web/src/leadDesk.css"), "utf8")

function rule(selector: string): string {
  const start = css.indexOf(`\n${selector} {`)
  if (start < 0) throw new Error(`no rule for ${selector}`)
  return css.slice(start, css.indexOf("}", start))
}

test("decision cards break long words and can shrink", () => {
  expect(rule(".decision")).toMatch(/overflow-wrap:\s*anywhere/)
  expect(rule(".decision")).toMatch(/min-width:\s*0/)
  expect(rule(".decision-meta > *")).toMatch(/min-width:\s*0/)
  expect(rule(".decision-option")).toMatch(/max-width:\s*100%/)
  expect(rule(".decision-option .btn")).toMatch(/overflow-wrap:\s*anywhere/)
})

// A pile of pending asks must scroll in its own box, not grow the pane (the Lead desk size bug).
test("the permission ask list is capped and scrolls", () => {
  const delegate = readFileSync(path.resolve("web/src/delegate.css"), "utf8")
  const start = delegate.indexOf("\n.permission-asks {")
  const block = delegate.slice(start, delegate.indexOf("}", start))
  expect(block).toMatch(/max-height:\s*\d+(%|px|vh)/)
  expect(block).toMatch(/overflow-y:\s*auto/)
})

test("the Decisions list never scrolls sideways", () => {
  expect(rule(".decisions-scroll")).toMatch(/overflow-x:\s*hidden/)
})
