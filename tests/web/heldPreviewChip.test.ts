import { createElement, type FunctionComponent } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { beforeEach, expect, test, vi } from "vitest"

const preview = vi.hoisted(() => ({ state: { kind: "ready", url: "/preview/abc/", bytes: 2_400_000, title: "Shell strip" } as Record<string, unknown> }))
const held = { status: "held", errors: 1, warnings: 0, issues: ["overlap: phone: a overlaps a @a"], readMinutes: 1, fixing: false }

vi.mock("../../web/src/useHtmlPreview.js", () => ({ useHtmlPreview: () => preview.state }))
vi.mock("../../web/src/useVisualCheck.js", () => ({ useVisualCheck: () => held }))

// A .tsx file: the root tsconfig (which checks tests) has no JSX, so it is imported by path.
const CHIP = "../../web/src/HtmlPreviewChip.js"
const { HtmlPreviewChip } = (await import(CHIP)) as { HtmlPreviewChip: FunctionComponent<{ link: { path: string; query: string; hash: string } }> }
const render = (): string => renderToStaticMarkup(createElement(HtmlPreviewChip, { link: { path: "/home/a/shots/strip.html", query: "", hash: "" } }))

beforeEach(() => {
  preview.state = { kind: "ready", url: "/preview/abc/", bytes: 2_400_000, title: "Shell strip" }
})

test("a held page says why in plain words and can still be opened", () => {
  const html = render()
  expect(html).toContain("Held: text overlaps on a phone")
  expect(html).toContain("Open anyway")
})

test("a held page that may not be previewed has no way to open it", () => {
  preview.state = { kind: "not_allowed" }
  expect(render()).not.toContain("Open anyway")
})
