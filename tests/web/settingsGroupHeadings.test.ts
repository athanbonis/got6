import { readFileSync } from "node:fs"
import path from "node:path"
import { expect, test } from "vitest"

// In Agents & providers the group headings (Agents, Providers) sit above the per-agent headings in size.
const css = readFileSync(path.resolve("web/src/settingsV2.css"), "utf8")

function rule(selector: string): string {
  const start = css.indexOf(`${selector} {`)
  if (start < 0) throw new Error(`no rule for ${selector}`)
  return css.slice(start, css.indexOf("}", start))
}

const px = (text: string): number => Number(/(\d+)px/.exec(text.match(/font(?:-size)?:[^;]*/)?.[0] ?? "")?.[1])

test("group headings are larger than per-agent headings and smaller than the section title", () => {
  const section = px(rule(".settings-page .grp h2"))
  const group = px(rule(".settings-page .grp-sub"))
  const kind = px(rule(".settings-page .grp .grp h2"))
  expect(kind).toBeLessThan(group)
  expect(group).toBeLessThan(section)
})
