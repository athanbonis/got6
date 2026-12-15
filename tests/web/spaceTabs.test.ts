import { expect, test } from "vitest"
import { parseStoredTab, SPACE_TABS, tabFor, tabKeyIndex, tabOnSpace } from "../../web/src/spaceTabs.js"

test("the tabs are Messages, About, Settings, Links and Progress, in that order", () => {
  expect(SPACE_TABS.map((tab) => tab.label)).toEqual(["Messages", "About", "Settings", "Links", "Progress"])
})

test("a stored tab only applies to its own space", () => {
  expect(tabFor({ spaceId: "s1", tab: "links" }, "s1")).toBe("links")
  expect(tabFor({ spaceId: "s1", tab: "links" }, "s2")).toBe("messages")
  expect(tabFor(null, "s1")).toBe("messages")
})

test("opening another space starts on Messages; staying keeps the choice", () => {
  expect(tabOnSpace({ spaceId: "s1", tab: "about" }, "s1")).toEqual({ spaceId: "s1", tab: "about" })
  expect(tabOnSpace({ spaceId: "s1", tab: "about" }, "s2")).toEqual({ spaceId: "s2", tab: "messages" })
  expect(tabOnSpace(null, "s2")).toEqual({ spaceId: "s2", tab: "messages" })
})

test("stored text is read back only when it is a known tab", () => {
  expect(parseStoredTab(JSON.stringify({ spaceId: "s1", tab: "about" }))).toEqual({ spaceId: "s1", tab: "about" })
  expect(parseStoredTab(JSON.stringify({ spaceId: "s1", tab: "settings" }))).toEqual({ spaceId: "s1", tab: "settings" })
  for (const raw of [null, "", "nope", "{}", "null", JSON.stringify({ spaceId: "s1", tab: "files" }), JSON.stringify({ spaceId: 3, tab: "about" })]) {
    expect(parseStoredTab(raw)).toBeNull()
  }
})

test("arrow keys move between tabs and wrap; Home and End jump", () => {
  expect(tabKeyIndex("ArrowRight", 0, 3)).toBe(1)
  expect(tabKeyIndex("ArrowRight", 2, 3)).toBe(0)
  expect(tabKeyIndex("ArrowLeft", 0, 3)).toBe(2)
  expect(tabKeyIndex("Home", 2, 3)).toBe(0)
  expect(tabKeyIndex("End", 0, 3)).toBe(2)
  expect(tabKeyIndex("ArrowDown", 0, 3)).toBeNull()
  expect(tabKeyIndex("Enter", 0, 3)).toBeNull()
})
