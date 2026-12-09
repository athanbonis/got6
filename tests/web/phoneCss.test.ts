import { readFileSync } from "node:fs"
import path from "node:path"
import { expect, test } from "vitest"

// Phone page and Settings phone section. Line endings are normalised: a Windows checkout has CRLF.
const css = readFileSync(path.resolve("web/src/phone.css"), "utf8").replace(/\r\n/g, "\n")
const app = readFileSync(path.resolve("web/src/PhoneApp.tsx"), "utf8").replace(/\r\n/g, "\n")

function rule(selector: string): string {
  const start = css.indexOf(`${selector} {`)
  if (start < 0) throw new Error(`no rule for ${selector}`)
  return css.slice(start, css.indexOf("}", start))
}

test("phone buttons and fields are at least 44px tall", () => {
  expect(rule(".phone .btn")).toMatch(/min-height:\s*44px/)
  expect(rule(".phone-digits input")).toMatch(/min-height:\s*48px/)
  expect(rule(".phone-field")).toMatch(/min-height:\s*52px/)
  expect(rule(".phone-answer textarea,\n.phone-box textarea")).toMatch(/min-height:\s*44px/)
  expect(rule(".phone .phone-send")).toMatch(/width:\s*44px/)
})

test("the plain-HTTP note stays on screen", () => {
  expect(rule(".phone-warn")).toMatch(/position:\s*sticky/)
})

test("the phone page reuses the shared pieces instead of its own", () => {
  expect(app).toContain('"phone bubble-chat"')
  expect(app).toContain('className="banner phone-warn"')
  expect(app).toContain("PHONE_HTTP_SHORT")
  expect(css).not.toMatch(/\.phone-(card|msg|warn-text)\b/)
})

test("the Settings phone rows are padded in the shared card and the log stays small", () => {
  expect(rule(".settings-page .banner.warn")).toMatch(/margin:\s*0 14px 12px/)
  expect(rule(".settings-page .phone-wide")).toMatch(/grid-column:\s*1 \/ -1/)
  expect(css.split("\n").length).toBeLessThan(560)
})

test("phone chat bubbles render Markdown through the shared FormattedText, paths as plain text", () => {
  expect(app).toContain('import { FormattedText } from "./FormattedText.js"')
  expect(app).toContain('<FormattedText id={message.id} text={message.text} paths={false} />')
  expect(app).not.toContain("{message.text}</div>")
})
