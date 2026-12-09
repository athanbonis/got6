import { readFileSync } from "node:fs"
import path from "node:path"
import { expect, test } from "vitest"

// The warning banner's accent must come after the shared border rule, or the shorthand wipes it out.
test("the warning banner keeps its left accent", () => {
  const css = readFileSync(path.resolve("web/src/decisionLog.css"), "utf8")
  const shared = css.indexOf(".log-warn,")
  const accent = css.search(/\.log-warn \{[^}]*border-left/)
  expect(shared).toBeGreaterThan(0)
  expect(accent).toBeGreaterThan(shared)
})
