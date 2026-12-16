import { expect, test } from "vitest"
import { checkSettingValue, SETTING_DEFAULTS, type SettingId, type SettingsView } from "../../src/shared/got6Settings.js"
import { isSettingsView } from "../../web/src/settingsView.js"
import { buildGroups, FEATURE_SETTINGS, PANEL_SETTING_IDS, settingRow, choiceLabel, formatTokens, parseNumberInput, shownNumber, sourceLabel, withBrowserPrefs, type SettingRow } from "../../web/src/settingsRows.js"
import { hashFor, parseHash } from "../../web/src/route.js"

const view = (overrides: Partial<Record<SettingId, { value: string | number | boolean; locked?: boolean; source?: "got6" | "claude" | "policy" }>> = {}): SettingsView => ({
  tokensToday: 1_840_000,
  settings: (Object.keys(SETTING_DEFAULTS) as SettingId[]).map((id) => ({
    id,
    value: overrides[id]?.value ?? SETTING_DEFAULTS[id],
    source: overrides[id]?.source ?? "got6",
    locked: overrides[id]?.locked ?? false,
    lockedWhy: overrides[id]?.locked ? "Set by your company." : null,
  })),
})

function settingRows(v: SettingsView | null): SettingRow[] {
  const owned = Object.values(FEATURE_SETTINGS).map((def) => settingRow(def, v))
  return [...buildGroups(v).flatMap((group) => group.rows.filter((row): row is SettingRow => row.kind !== "link")), ...owned]
}

test("every setting has exactly one row, in the mock's groups", () => {
  expect(buildGroups(null).map((group) => group.title)).toEqual(["All agents", "Chat", "Appearance", "Privacy and security", "Spending", "Updates"])
  expect(settingRows(null).map((row) => row.id).sort()).toEqual(Object.keys(SETTING_DEFAULTS).filter((id) => !(PANEL_SETTING_IDS as readonly string[]).includes(id)).sort())
})

test("model and permission mode are link rows, not controls", () => {
  const links = buildGroups(null).flatMap((group) => group.rows.filter((row) => row.kind === "link"))
  expect(links.map((row) => row.name)).toEqual(["Agent model and effort", "Permission mode"])
})

test("rows show defaults before the server answers", () => {
  const row = settingRows(null).find((item) => item.id === "helperCap")
  expect(row).toMatchObject({ value: 3, source: "got6", locked: false, changed: false })
})

test("a changed value offers reset; a locked row shows policy and the why, never reset", () => {
  const rows = settingRows(view({ helperCap: { value: 5 }, leadPermissionMode: { value: "auto", locked: true, source: "claude" } }))
  expect(rows.find((row) => row.id === "helperCap")?.changed).toBe(true)
  const locked = rows.find((row) => row.id === "leadPermissionMode")
  expect(locked).toMatchObject({ locked: true, source: "policy", lockedWhy: "Set by your company.", changed: false })
})

test("source text", () => {
  expect(sourceLabel("got6")).toBe("Got6 default")
  expect(sourceLabel("claude")).toBe("Your Claude settings")
  expect(sourceLabel("policy")).toBe("Company policy")
})

test("handover is shown in thousands and parsed back", () => {
  const row = settingRows(view()).find((item) => item.id === "handoverTokens")
  if (row === undefined) throw new Error("no row")
  expect(shownNumber(row)).toBe(200)
  expect(row.range).toEqual({ min: 50, max: 1000 })
  expect(parseNumberInput(row, " 300 ")).toBe(300_000)
  expect(parseNumberInput(row, "10")).toBeNull()
})

test("number input must be a whole number inside the range", () => {
  const row = settingRows(view()).find((item) => item.id === "helperCap")
  if (row === undefined) throw new Error("no row")
  expect(parseNumberInput(row, "4")).toBe(4)
  for (const bad of ["", "0", "11", "2.5", "-1", "abc"]) expect(parseNumberInput(row, bad)).toBeNull()
})

test("tokens read short", () => {
  expect(formatTokens(1_840_000)).toBe("1.84M")
  expect(formatTokens(2_000_000)).toBe("2M")
  expect(formatTokens(620_000)).toBe("620k")
  expect(formatTokens(950)).toBe("950")
  expect(formatTokens(null)).toBe("Not known")
})

test("a server answer is checked before use", () => {
  expect(isSettingsView(view())).toBe(true)
  expect(isSettingsView({ settings: [], tokensToday: null })).toBe(true)
  expect(isSettingsView({ settings: [{ id: "nope", value: 1, source: "got6", locked: false, lockedWhy: null }], tokensToday: null })).toBe(false)
  expect(isSettingsView({ settings: [], tokensToday: "1" })).toBe(false)
  expect(isSettingsView(null)).toBe(false)
})

test("settings has its own address", () => {
  expect(hashFor({ view: "settings" })).toBe("#/settings")
  expect(parseHash("#/settings")).toEqual({ view: "settings" })
})

test("autocomplete and the chime show this browser's choice unless locked", () => {
  const view = {
    tokensToday: null,
    settings: [
      { id: "autocomplete" as const, value: false, source: "got6" as const, locked: false, lockedWhy: null },
      { id: "leadSound" as const, value: false, source: "policy" as const, locked: true, lockedWhy: "x" },
      { id: "theme" as const, value: "dark", source: "got6" as const, locked: false, lockedWhy: null },
      { id: "liveOnBattery" as const, value: false, source: "got6" as const, locked: false, lockedWhy: null },
    ],
  }
  const shown = withBrowserPrefs(view, { autocomplete: true, leadSound: true })
  // The Live background choices are saved settings now, so the browser does not override them.
  expect(shown?.settings.map((setting) => setting.value)).toEqual([true, false, "dark", false])
  expect(withBrowserPrefs(null, {})).toBeNull()
})

test("Updates: channel is stable by default, Preview (stored as latest) is the opt-in; auto update starts off", () => {
  const rows = settingRows(null)
  expect(rows.find((row) => row.id === "updateChannel")).toMatchObject({ kind: "segment", value: "stable", choices: ["stable", "latest"] })
  expect(rows.find((row) => row.id === "autoUpdate")).toMatchObject({ kind: "switch", value: false })
  expect(choiceLabel("stable")).toBe("Stable")
  expect(choiceLabel("latest")).toBe("Preview")
})

test("the bug report repo is a text row that only takes org/repo", () => {
  expect(settingRows(null).find((row) => row.id === "bugReportRepo")).toMatchObject({ kind: "text", value: "athanbonis/got6" })
  expect(checkSettingValue("bugReportRepo", "acme/tool")).toBe("acme/tool")
  expect(checkSettingValue("bugReportRepo", "https://github.com/acme/tool")).toBe("acme/tool")
  expect(checkSettingValue("bugReportRepo", "not a repo")).toBeNull()
  expect(checkSettingValue("bugReportRepo", 5)).toBeNull()
})

test("Chat: the away time is 30 minutes, with 15, 60 and 120 to pick; there is no 'Where we stand' row", () => {
  const rows = settingRows(null)
  expect(rows.some((row) => (row.id as string) === "whereWeStand")).toBe(false)
  expect(rows.find((row) => row.id === "awayMinutes")).toMatchObject({ kind: "segment", value: "30", choices: ["15", "30", "60", "120"] })
  expect(choiceLabel("120")).toBe("2 hours")
  expect(choiceLabel("15")).toBe("15 min")
})

test("spending settings: off by default, budgets in k tokens and validated", () => {
  expect(settingRows(null).find((row) => row.id === "spendingOn")).toMatchObject({ kind: "switch", value: false })
  expect(settingRows(null).find((row) => row.id === "spendingAgentTokens")).toMatchObject({ kind: "number", value: 2_000_000, divisor: 1000 })
  expect(checkSettingValue("spendingAgentTokens", 500_000)).toBe(500_000)
  expect(checkSettingValue("spendingSpaceTokens", 5)).toBeNull()
  expect(checkSettingValue("spendingOn", "yes")).toBeNull()
})

test("the connectors row's own note names no agent product: what it does comes from what runs the lead", () => {
  const row = buildGroups(view()).flatMap((group) => group.rows).find((one) => one.kind !== "link" && one.id === "leadConnectors")
  expect(row?.note).toBeTruthy()
  expect(row?.note).not.toMatch(/claude|codex/i)
})
