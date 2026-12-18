import { readFileSync } from "node:fs"
import path from "node:path"
import { expect, test } from "vitest"

// The Lead chat isolates its stacking context (shell/shell.css), so a dialog rendered inside it
// painted under the top bar. Dialogs must render on document.body.
const dialog = readFileSync(path.resolve("web/src/Dialog.tsx"), "utf8")
const graphCss = readFileSync(path.resolve("web/src/shell/shell.css"), "utf8")
const styles = readFileSync(path.resolve("web/src/styles.css"), "utf8")

function zIndex(css: string, selector: string): number {
  const start = css.indexOf(`\n${selector} {`)
  if (start < 0) throw new Error(`no rule for ${selector}`)
  const match = /z-index:\s*(\d+)/.exec(css.slice(start, css.indexOf("}", start)))
  if (!match) throw new Error(`no z-index on ${selector}`)
  return Number(match[1])
}

test("the Lead chat is its own stacking context (why dialogs need the portal)", () => {
  expect(graphCss).toMatch(/\.lead-chat\s*\{[^}]*isolation:\s*isolate/)
})

test("dialogs render through a portal on document.body", () => {
  expect(dialog).toMatch(/import \{ createPortal \} from "react-dom"/)
  expect(dialog).toMatch(/return createPortal\(\s*<div\s+className="overlay"[\s\S]*document\.body,?\s*\)/)
})

test("the dialog overlay sits above the top bar", () => {
  expect(zIndex(styles, ".overlay")).toBeGreaterThan(zIndex(styles, ".topbar"))
})
