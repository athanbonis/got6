import { expect, test } from "vitest"
import { gateSlotRows, withSlotSetting, SLOT_CHOICES } from "../../web/src/gateSettingsRows.js"
import { DEFAULT_SLOT_SETTINGS } from "../../src/shared/qualityGate.js"

test("a row per repo slot, company first by default, without the slop check", () => {
  const rows = gateSlotRows(DEFAULT_SLOT_SETTINGS)
  expect(rows.map((row) => row.slot)).toEqual(["tests", "security", "health", "review", "fresh"])
  expect(rows.every((row) => row.value === "company")).toBe(true)
  expect(rows[0]?.label).toBe("Tests")
})

test("three plain choices", () => {
  expect(SLOT_CHOICES.map((choice) => choice.label)).toEqual(["Company first", "Got6 only", "Both"])
})

test("changing one slot leaves the others", () => {
  const next = withSlotSetting(DEFAULT_SLOT_SETTINGS, "security", "both")
  expect(next.security).toBe("both")
  expect(next.tests).toBe("company")
  expect(DEFAULT_SLOT_SETTINGS.security).toBe("company")
})
