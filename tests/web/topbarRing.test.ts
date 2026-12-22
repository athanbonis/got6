import { readFileSync } from "node:fs"
import path from "node:path"
import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { expect, test } from "vitest"

// .tsx files: the root tsconfig (which checks tests) has no JSX, so they are imported by path.
const TOP_BAR = "../../web/src/TopBar.js"

const read = (file: string): string => readFileSync(path.resolve("web/src", file), "utf8").replace(/\r\n/g, "\n")
const rule = (css: string, selector: string): string => {
  const at = css.indexOf(`${selector} {`)
  expect(at, selector).toBeGreaterThanOrEqual(0)
  return css.slice(at, css.indexOf("}", at))
}

async function bar(live: unknown, start: unknown = null): Promise<string> {
  const { TopBar } = (await import(TOP_BAR)) as { TopBar: (props: Record<string, unknown>) => unknown }
  return renderToStaticMarkup(
    createElement(TopBar as never, { start, end: createElement("div", { className: "topbar-profile" }), live }),
  )
}

test("the phone slot is the first thing in the right zone, in any state", async () => {
  const live = createElement("span", { className: "topbar-live" })
  for (const start of [null, createElement("div", { className: "topbar-rail" })]) {
    const html = await bar(live, start)
    const end = html.slice(html.indexOf('<div class="topbar-end">'))
    expect(end.startsWith('<div class="topbar-end"><span class="topbar-live"></span><div class="topbar-profile">')).toBe(true)
    expect(html).not.toContain("search")
  }
  expect(await bar(null)).not.toContain("topbar-live")
})

test("the ring and the preset chip share that one slot, ring first, whatever mounts first", () => {
  const app = read("App.tsx")
  expect(app).toContain('live={<span ref={setLiveSlot} className="topbar-live" />}')
  // The ring is drawn by the app on every page; the preset chip on the Lead page, into the same slot, on every width.
  expect(app).toContain("<ProgressRing ")
  expect(app).toContain("slot={liveSlot}")
  expect(app).toContain("{leadOpen && <PresetChip slot={liveSlot} ")
  expect(read("LeadHomePane.tsx")).not.toContain("<ProgressRing")
  const css = read("phoneLayout.css")
  expect(rule(css, ".topbar-live .progress-ring")).toContain("order: 1;")
  const chip = read("presets.css")
  expect(rule(chip, ".ps-chip")).toContain("order: 2;")
  // No margins: nothing pushes either one to another place.
  expect(rule(chip, ".ps-chip")).not.toContain("margin")
  expect(rule(css, ".progress-ring")).not.toContain("margin")
  expect(rule(css, ".topbar-live")).toMatch(/flex: none;/)
})

test("long titles are cut with an ellipsis and leave room for the right zone", () => {
  const css = read("phoneLayout.css")
  expect(css).toMatch(/> h1 \{\s*min-width: 0;\s*overflow: hidden;\s*text-overflow: ellipsis;\s*white-space: nowrap;/)
  expect(css).not.toContain("padding-right: 104px")
  expect(css).toContain("padding-right: calc(152px + var(--usage-room, 0px));")
})
