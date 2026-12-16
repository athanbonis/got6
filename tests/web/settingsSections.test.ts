import { expect, test } from "vitest"
import { LEAD_MODES, modeId } from "../../src/shared/leadModes.js"
import { buildGroups } from "../../web/src/settingsRows.js"
import { buildSections, resolveSection, searchItems, searchSettings, SECTION_DEFS } from "../../web/src/settingsSections.js"

test("every row of the page lands in exactly one section", () => {
  const groups = buildGroups(null)
  const all = groups.flatMap((group) => group.rows).length
  const placed = buildSections(groups).flatMap((section) => section.rows).length
  expect(placed).toBe(all)
  expect(new Set(SECTION_DEFS.map((def) => def.id)).size).toBe(SECTION_DEFS.length)
})

test("theme is under Appearance", () => {
  const look = buildSections(buildGroups(null)).find((section) => section.def.id === "look")
  expect(look?.rows.map((row) => (row.kind === "link" ? row.link : row.id))).toContain("theme")
})

test("search matches names, notes and synonyms, all words", () => {
  const items = searchItems(buildSections(buildGroups(null)))
  expect(searchSettings(items, "chime")[0]?.key).toBe("leadSound")
  expect(searchSettings(items, "catppuccin")[0]?.key).toBe("theme")
  expect(searchSettings(items, "zzzz")).toEqual([])
  expect(searchSettings(items, "lead sound").map((hit) => hit.key)).toContain("leadSound")
  expect(searchSettings(items, "character")[0]?.section).toBe("lead")
})

test("Relaxed replaces Chatty and an old saved value still loads", () => {
  expect(LEAD_MODES.some((mode) => mode.name === "Chatty")).toBe(false)
  expect(LEAD_MODES.find((mode) => mode.id === "relaxed")?.beta).toBe(true)
  expect(modeId("chatty")).toBe("relaxed")
  expect(modeId("wingman")).toBe("wingman")
  expect(modeId("nonsense")).toBe("default")
})

test("the agents section is Agents & providers, and Ctrl+K still finds it by the old name", () => {
  const sections = buildSections(buildGroups(null))
  expect(sections.find((section) => section.def.id === "agents")?.def.title).toBe("Agents & providers")
  const hit = searchSettings(searchItems(sections), "agents and models")
  expect(hit.some((item) => item.section === "agents")).toBe(true)
})

test("providers are a group of Agents & providers; the old id and old names still land there", () => {
  expect(SECTION_DEFS.some((def) => def.id === "providers")).toBe(false)
  expect(resolveSection("providers")).toEqual({ section: "agents", anchor: "settings-row-providersGroup" })
  expect(resolveSection("lead")).toEqual({ section: "lead", anchor: null })
  const items = searchItems(buildSections(buildGroups(null)))
  const groups = items.filter((item) => item.section === "agents" && item.key.endsWith("Group") || item.key === "agentsSection")
  expect(groups.map((item) => item.key).sort()).toEqual(["agentsSection", "connectionsGroup", "providersGroup"])
  expect(resolveSection("connections")).toEqual({ section: "agents", anchor: "settings-row-connectionsGroup" })
  expect(searchSettings(items, "slack gmail")[0]).toMatchObject({ key: "connectionsGroup", section: "agents" })
  expect(searchSettings(items, "api providers")[0]).toMatchObject({ key: "providersGroup", section: "agents" })
  expect(searchSettings(items, "agents and models").map((item) => item.key)).toContain("agentsSection")
})

test("About is the last section, and search finds it by licences and version", () => {
  expect(SECTION_DEFS.at(-1)?.id).toBe("about")
  const items = searchItems(buildSections(buildGroups(null)))
  expect(searchSettings(items, "licences")[0]).toMatchObject({ key: "about", section: "about" })
  expect(searchSettings(items, "version").map((item) => item.key)).toContain("about")
})
