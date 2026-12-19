import { expect, test } from "vitest"
import { LEAD_MODES, modeId } from "../../src/shared/leadModes.js"
import { SETTING_DEFAULTS, type SettingId, type SettingsView } from "../../src/shared/got6Settings.js"
import { buildGroups, FEATURE_SETTINGS, PANEL_SETTING_IDS, settingRow } from "../../web/src/settingsRows.js"
import { openAround, type Foldable } from "../../web/src/settingsReveal.js"
import { advancedNote, buildSections, resolveSection, rowsNote, searchItems, searchSettings, SECTION_DEFS } from "../../web/src/settingsSections.js"

test("every row of the page lands in exactly one section", () => {
  const groups = buildGroups(null)
  const all = groups.flatMap((group) => group.rows).length
  const placed = buildSections(groups).flatMap((section) => [...section.rows, ...section.advanced]).length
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

test("Natural replaces Relaxed and Chatty, and old saved values still load", () => {
  expect(LEAD_MODES.some((mode) => mode.name === "Chatty")).toBe(false)
  expect(LEAD_MODES.some((mode) => mode.name === "Relaxed")).toBe(false)
  expect(LEAD_MODES.find((mode) => mode.id === "natural")?.beta).toBe(true)
  expect(modeId("chatty")).toBe("natural")
  expect(modeId("relaxed")).toBe("natural")
  expect(modeId("wingman")).toBe("wingman")
  expect(modeId("nonsense")).toBe("default")
})

test("the agents section is Agents & providers, and the settings search still finds it by the old name", () => {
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

const key = (row: { kind: string }): string => ("link" in row ? String(row.link) : String((row as unknown as { id: string }).id))

test("every setting is in exactly one section, and none lands in General by default", () => {
  const named = SECTION_DEFS.flatMap((def) => [...def.rows, ...(def.advanced ?? [])])
  expect(new Set(named).size).toBe(named.length)
  const elsewhere: string[] = [...Object.values(FEATURE_SETTINGS).map((def) => def.id), ...PANEL_SETTING_IDS]
  expect([...named.filter((id) => id !== "agentModel" && id !== "permissionMode"), ...elsewhere].sort()).toEqual(Object.keys(SETTING_DEFAULTS).sort())
  expect(buildGroups(null).flatMap((group) => group.rows).map(key).sort()).toEqual([...named].sort())
})

test("Agents and Lead show the few needed first", () => {
  const rows = (id: string) => buildSections(buildGroups(null)).find((section) => section.def.id === id)!
  expect(rows("agents").rows.map(key)).toEqual(["agentModel", "permissionMode", "autoHandover", "hibernate"])
  expect(rows("lead").rows.map(key)).toEqual(["leadPermissionMode", "leadMode", "leadMaxAgents"])
  expect(rows("lead").advanced.map(key)).toEqual(["leadChoresOff", "leadBusySeconds", "leadNotesWithoutAsking", "leadMessagesAutoAgents", "leadTrimmed", "leadConnectors"])
  expect(rows("general").rows.map(key)).toEqual(["updateChannel", "autoUpdate", "autocomplete", "awayMinutes"])
})

test("search and a direct link find every setting, also in Advanced and in an agent's own part", () => {
  const features = Object.values(FEATURE_SETTINGS).map((def) => settingRow(def, null))
  const items = searchItems(buildSections(buildGroups(null)), features)
  expect(new Set(items.map((item) => item.key)).size).toBe(items.length)
  for (const id of Object.keys(SETTING_DEFAULTS).filter((one) => !(PANEL_SETTING_IDS as readonly string[]).includes(one))) {
    const item = items.find((one) => one.key === id)
    expect(item, id).toBeDefined()
    expect(searchSettings(items, item!.name).map((hit) => hit.key), id).toContain(id)
    expect(resolveSection(id), id).toEqual({ section: item!.section, anchor: `settings-row-${id}` })
  }
  expect(searchSettings(items, "trusted orgs")[0]).toMatchObject({ key: "trustedOrgs", section: "agents" })
  expect(resolveSection("styleNotes")).toEqual({ section: "lead", anchor: "settings-row-styleNotes" })
})

test("going to a setting opens every closed part around it", () => {
  const outer: Foldable = { open: false, parentElement: null, closest: () => outer }
  const between: Foldable = { parentElement: outer, closest: () => outer }
  const inner: Foldable = { open: false, parentElement: between, closest: () => inner }
  openAround({ parentElement: inner, closest: () => inner })
  expect([inner.open, outer.open]).toEqual([true, true])
  openAround({ parentElement: null, closest: () => null })
})

test("a closed Advanced says what is changed or locked inside", () => {
  const view = (changes: Partial<Record<SettingId, { value: number | boolean; locked?: boolean }>>): SettingsView => ({
    tokensToday: null,
    settings: (Object.keys(SETTING_DEFAULTS) as SettingId[]).map((id) => ({ id, value: changes[id]?.value ?? SETTING_DEFAULTS[id], source: "got6", locked: changes[id]?.locked ?? false, lockedWhy: null })),
  })
  const advanced = (changes: Parameters<typeof view>[0]) => buildSections(buildGroups(view(changes))).find((section) => section.def.id === "agents")!.advanced
  expect(rowsNote(advanced({}))).toBeNull()
  expect(rowsNote(advanced({ handoverTokens: { value: 300_000 }, repoTrustDefault: { value: true, locked: true } }))).toBe("1 changed, 1 set by company policy")
  expect(rowsNote(advanced({}), 2)).toBe("2 changed")
  expect(advancedNote(0)).toBeNull()
})

test("Go on after a usage limit sits under Advanced right after Sleep after, and search finds it there", () => {
  const sections = buildSections(buildGroups(null))
  const agents = sections.find((section) => section.def.id === "agents")!
  const advanced = agents.advanced.map((row) => (row.kind === "link" ? row.link : row.id))
  expect(advanced.indexOf("resumeAfterLimit")).toBe(advanced.indexOf("hibernateMinutes") + 1)
  const hit = searchSettings(searchItems(sections), "usage limit").find((item) => item.key === "resumeAfterLimit")
  expect(hit?.section).toBe("agents")
})
