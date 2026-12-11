import { expect, test } from "vitest"
import { readFileSync } from "node:fs"
import { ICON_VERSION, leadDotShown, tabBadge } from "../../web/src/tabBadge.js"

test("every page that names the favicon uses the current icon version", () => {
  const pages = ["web/index.html", "src/server/http/sessionGate.ts"]
  for (const file of pages) {
    const versions = [...readFileSync(file, "utf8").matchAll(/favicon\.svg\?(v=\d+)/g)].map((match) => match[1])
    expect(versions.length, file).toBeGreaterThan(0)
    expect(new Set(versions), file).toEqual(new Set([ICON_VERSION]))
  }
})

test("the tab title never shows a number; the favicon gets a dot only with the Lead dot", () => {
  expect(tabBadge(false)).toEqual({ title: "Got6", icon: "/favicon.svg?v=4" })
  expect(tabBadge(true)).toEqual({ title: "Got6", icon: "/favicon-unread.svg?v=4" })
})

test("on Lead itself no dot shows; elsewhere the Lead dot shows while something waits", () => {
  const dot = { needs: true, label: "decisions waiting" }
  expect(leadDotShown(dot, true)).toBeNull()
  expect(leadDotShown(dot, false)).toBe(dot)
  expect(leadDotShown(null, false)).toBeNull()
})
