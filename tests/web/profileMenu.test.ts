import { expect, test } from "vitest"
import { PROFILE_ITEMS_AFTER_USAGE, PROFILE_ITEMS_BEFORE_USAGE } from "../../web/src/profileMenu.js"
import { buildGroups } from "../../web/src/settingsRows.js"
import { buildSections, searchItems, searchSettings } from "../../web/src/settingsSections.js"

test("the profile menu keeps only the slim list, in order", () => {
  const labels = [...PROFILE_ITEMS_BEFORE_USAGE, ...PROFILE_ITEMS_AFTER_USAGE].map((item) => item.label)
  expect(labels).toEqual(["Settings", "Usage", "Setup…", "How Got6 works", "What's new", "Report a bug…", "Keyboard shortcuts"])
})

test("Settings finds the moved items, also by their old menu names", () => {
  const items = searchItems(buildSections(buildGroups(null)))
  const first = (query: string) => searchSettings(items, query)[0]
  expect(first("edit name")).toMatchObject({ key: "profileName", section: "profile" })
  expect(first("change avatar")).toMatchObject({ key: "profileAvatar", section: "profile" })
  expect(first("theme")).toMatchObject({ key: "theme", section: "look" })
  expect(first("notifications")).toMatchObject({ key: "notifications", section: "notify" })
  expect(first("extensions")).toMatchObject({ key: "extensions", section: "extensions" })
})

test("Usage is in the menu: phones have no rings in the top bar", () => {
  expect(PROFILE_ITEMS_BEFORE_USAGE.map((item) => item.id)).toContain("usage")
})
