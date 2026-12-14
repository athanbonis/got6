import { expect, test } from "vitest"
import { checkSettingValue, SETTING_DEFAULTS } from "../../src/shared/got6Settings.js"
import { LEAD_MODES, modeId, toneChangeNote, toneParagraph } from "../../src/shared/leadModes.js"
import { parseStoredSettings } from "../../src/server/settings/settingsStore.js"

test("leadMode defaults to straight; unknown falls back; chatty reads as relaxed", () => {
  expect(SETTING_DEFAULTS.leadMode).toBe("straight")
  expect(checkSettingValue("leadMode", "default")).toBe("default")
  expect(checkSettingValue("leadMode", "wingman")).toBe("wingman")
  expect(checkSettingValue("leadMode", "nonsense")).toBe("default")
  expect(checkSettingValue("leadMode", "chatty")).toBe("relaxed")
  expect(checkSettingValue("leadMode", 3)).toBeNull()
  expect(parseStoredSettings(JSON.stringify({ leadMode: "chatty" }))).toEqual({ leadMode: "relaxed" })
  expect(parseStoredSettings(JSON.stringify({ leadMode: "zzz" }))).toEqual({ leadMode: "default" })
  expect(modeId(undefined)).toBe("default")
})

test("every mode but Default has a short tone; Default adds nothing", () => {
  expect(toneParagraph("default")).toBe("")
  for (const mode of LEAD_MODES.filter((one) => one.id !== "default")) {
    expect(toneParagraph(mode.id)).toContain(mode.tone)
    expect(mode.tone.length).toBeGreaterThan(10)
    expect(mode.tone.length).toBeLessThan(120)
    expect(toneChangeNote(mode.id)).toContain(`Tone changed to ${mode.name}.`)
  }
  expect(toneChangeNote("relaxed")).toContain("Tone changed to Relaxed.")
})

test("each mode but Default has 2-3 short example replies, shown in the tone paragraph and the change note", () => {
  expect(LEAD_MODES.find((mode) => mode.id === "default")?.examples).toEqual([])
  for (const mode of LEAD_MODES.filter((one) => one.id !== "default")) {
    expect(mode.examples.length).toBeGreaterThanOrEqual(2)
    expect(mode.examples.length).toBeLessThanOrEqual(3)
    for (const example of mode.examples) {
      expect(example.length).toBeLessThan(260)
      expect(toneParagraph(mode.id)).toContain(example)
      expect(toneChangeNote(mode.id)).toContain(example)
    }
  }
})

test("the examples use demo names only", () => {
  const all = LEAD_MODES.flatMap((mode) => mode.examples).join(" ")
  expect(all).not.toMatch(/Got6|#[0-9]{3,}/i)
})
