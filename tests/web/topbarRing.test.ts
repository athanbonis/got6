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
    createElement(TopBar as never, { spaces: [], agents: [], focusRequest: 0, onPick: () => undefined, onOpenChange: () => undefined, accounts: [], onOpenUsage: () => undefined, start, nav: null, end: createElement("div", { className: "topbar-profile" }), live }),
  )
}

test("the phone slot is the first thing in the right zone, in any state", async () => {
  const live = createElement("span", { className: "topbar-live" })
  for (const start of [null, createElement("div", { className: "topbar-rail" })]) {
    const html = await bar(live, start)
    const end = html.slice(html.indexOf('<div class="topbar-end">'))
    expect(end.startsWith('<div class="topbar-end"><span class="topbar-live"></span><div class="topbar-usage">')).toBe(true)
    expect(html.indexOf('class="search"')).toBeLessThan(html.indexOf("topbar-live"))
  }
  expect(await bar(null)).not.toContain("topbar-live")
})

test("the ring and Auto share that one slot, ring first, whatever mounts first", () => {
  const app = read("App.tsx")
  expect(app).toContain('live={mode === "compact" ? <span ref={setLiveSlot} className="topbar-live" /> : null}')
  // The ring is drawn by the app on every phone page; Auto by the Lead page into the same slot.
  expect(app).toContain("{phone && <ProgressRing ")
  expect(app).toContain("slot={liveSlot}")
  expect(read("LeadHomePane.tsx")).toContain("<LeadModeLabel slot={props.liveSlot} />")
  expect(read("LeadHomePane.tsx")).not.toContain("<ProgressRing")
  const css = read("phoneLayout.css")
  expect(rule(css, ".topbar-live .progress-ring")).toContain("order: 1;")
  expect(rule(css, ".lead-mode-label")).toContain("order: 2;")
  // No auto margins: nothing pushes either one to another place.
  expect(rule(css, ".lead-mode-label")).not.toContain("margin")
  expect(rule(css, ".progress-ring")).not.toContain("margin")
  expect(rule(css, ".topbar-live")).toMatch(/flex: none;/)
})

test("long titles are cut with an ellipsis and leave room for the right zone", () => {
  const css = read("phoneLayout.css")
  expect(css).toMatch(/> h1 \{\s*min-width: 0;\s*overflow: hidden;\s*text-overflow: ellipsis;\s*white-space: nowrap;/)
  expect(css).not.toContain("padding-right: 104px")
  expect(css).toContain("padding-right: 152px;")
})
