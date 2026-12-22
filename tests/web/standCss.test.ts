import { readFileSync } from "node:fs"
import path from "node:path"
import { expect, test } from "vitest"

// "Got6 is working…" has one fixed row right above the box; "Where we stand" is in the box's bottom row.
const bubbles = readFileSync(path.resolve("web/src/chatBubbles.css"), "utf8")

function rule(selector: string): string {
  const start = bubbles.indexOf(`${selector} {`)
  if (start < 0) throw new Error(`no rule for ${selector}`)
  return bubbles.slice(start, bubbles.indexOf("}", start))
}

test("one row: working line left, a note right, same baseline, fixed height", () => {
  const row = rule(".status-row")
  expect(row).toMatch(/display:\s*flex/)
  expect(row).toMatch(/justify-content:\s*space-between/)
  expect(row).toMatch(/align-items:\s*baseline/)
  expect(row).toMatch(/(^|[^-])height:\s*\d+px/)
})

test("the row lines up with the chat column, like the bubbles", () => {
  expect(rule(".bubble-chat .status-row")).toMatch(/padding-left:\s*calc\(var\(--chat-pad\) \+ var\(--bubble-indent\)\)/)
  expect(rule(".bubble-chat .status-row")).toMatch(/padding-right:\s*var\(--chat-pad\)/)
})

test("Where we stand sits in the box's bottom row, muted, and drops its text in a narrow box", () => {
  expect(rule(".composer-box:has(> .composer-aside-row)")).toMatch(/container:\s*composer-box \/ inline-size/)
  expect(rule(".composer-aside-row .stand-btn")).toMatch(/color:\s*var\(--muted\)/)
  expect(bubbles).toMatch(/@container composer-box \(max-width: \d+px\) \{\s*\.stand-label \{\s*display:\s*none/)
})

test("Where we stand keeps the group's gap from Send", () => {
  const gap = rule(".lead-aside").match(/gap:\s*(\d+px)/)?.[1]
  expect(gap).toBeDefined()
  expect(rule(".composer-aside-row")).toMatch(new RegExp(`margin-right:\\s*${gap}`))
})

test("the row comes after the deck, right above the box, and holds the working line", () => {
  const channel = readFileSync(path.resolve("web/src/Channel.tsx"), "utf8")
  const deck = channel.indexOf("{props.aboveComposer}")
  const row = channel.indexOf('<div className="status-row">')
  const box = channel.search(/<Composer\r?\n/)
  expect(deck).toBeGreaterThan(0)
  expect(row).toBeGreaterThan(deck)
  expect(channel.indexOf("<WorkingLine ", row)).toBeGreaterThan(row)
  expect(box).toBeGreaterThan(row)
})
