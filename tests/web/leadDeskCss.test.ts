import { readFileSync } from "node:fs"
import path from "node:path"
import { expect, test } from "vitest"

// A pile of pending asks must scroll in its own box, not grow the pane (the Lead desk size bug).
test("the permission ask list is capped and scrolls", () => {
  const delegate = readFileSync(path.resolve("web/src/delegate.css"), "utf8")
  const start = delegate.indexOf("\n.permission-asks {")
  const block = delegate.slice(start, delegate.indexOf("}", start))
  expect(block).toMatch(/max-height:\s*\d+(%|px|vh)/)
  expect(block).toMatch(/overflow-y:\s*auto/)
})
