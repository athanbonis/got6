import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { expect, test } from "vitest"
import { nearestScroll, SettingsBar } from "../../web/src/settingsBar.js"

const head = createElement("header", { className: "channel-head" }, "Settings")
const tabs = createElement("nav", { className: "side-nav" }, "Tabs")

test("the sticky bar wraps the header and the tabs together", () => {
  const html = renderToStaticMarkup(createElement(SettingsBar, { header: head, tabs }))
  expect(html).toBe('<div class="settings-bar"><header class="channel-head">Settings</header><nav class="side-nav">Tabs</nav></div>')
})

test("wide, the bar holds only the header (the list stays in the page grid)", () => {
  const html = renderToStaticMarkup(createElement(SettingsBar, { header: head, tabs: null }))
  expect(html).toBe('<div class="settings-bar"><header class="channel-head">Settings</header></div>')
})

const strip = { size: 300, full: 900 }
test("nearestScroll: a tab already in view does not move the strip", () => {
  expect(nearestScroll({ start: 100, size: 80 }, { ...strip, scroll: 50 })).toBe(50)
})

test("nearestScroll: a tab past the right edge scrolls just enough, with a small gap", () => {
  expect(nearestScroll({ start: 400, size: 100 }, { ...strip, scroll: 0 })).toBe(212)
})

test("nearestScroll: a tab before the left edge scrolls back just enough", () => {
  expect(nearestScroll({ start: 120, size: 80 }, { ...strip, scroll: 300 })).toBe(108)
})

test("nearestScroll: never past either end", () => {
  expect(nearestScroll({ start: 2, size: 60 }, { ...strip, scroll: 40 })).toBe(0)
  expect(nearestScroll({ start: 850, size: 50 }, { ...strip, scroll: 400 })).toBe(600)
})
