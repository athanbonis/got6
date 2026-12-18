import { expect, test } from "vitest"
import { checkSettingValue, SETTING_DEFAULTS } from "../../src/shared/got6Settings.js"
import { LEAD_MODES, modeId, toneChangeNote, toneParagraph } from "../../src/shared/leadModes.js"
import { parseStoredSettings } from "../../src/server/settings/settingsStore.js"

test("leadMode defaults to straight; unknown falls back; relaxed and chatty read as natural", () => {
  expect(SETTING_DEFAULTS.leadMode).toBe("straight")
  expect(checkSettingValue("leadMode", "default")).toBe("default")
  expect(checkSettingValue("leadMode", "wingman")).toBe("wingman")
  expect(checkSettingValue("leadMode", "nonsense")).toBe("default")
  expect(checkSettingValue("leadMode", "chatty")).toBe("natural")
  expect(checkSettingValue("leadMode", "relaxed")).toBe("natural")
  expect(checkSettingValue("leadMode", "natural")).toBe("natural")
  expect(checkSettingValue("leadMode", 3)).toBeNull()
  expect(parseStoredSettings(JSON.stringify({ leadMode: "chatty" }))).toEqual({ leadMode: "natural" })
  expect(parseStoredSettings(JSON.stringify({ leadMode: "relaxed" }))).toEqual({ leadMode: "natural" })
  expect(parseStoredSettings(JSON.stringify({ leadMode: "zzz" }))).toEqual({ leadMode: "default" })
  expect(modeId(undefined)).toBe("default")
})

test("every mode but Default has a short tone (Natural a block of 10 lines); Default adds nothing", () => {
  expect(toneParagraph("default")).toBe("")
  for (const mode of LEAD_MODES.filter((one) => one.id !== "default")) {
    expect(toneParagraph(mode.id)).toContain(mode.tone)
    expect(mode.tone.length).toBeGreaterThan(10)
    expect(mode.tone.length).toBeLessThan(mode.id === "natural" ? 1200 : 120)
    expect(mode.tone.split("\n").length).toBeLessThanOrEqual(mode.id === "natural" ? 10 : 1)
    expect(toneChangeNote(mode.id)).toContain(`Tone changed to ${mode.name}.`)
  }
  expect(toneChangeNote("relaxed")).toContain("Tone changed to Natural.")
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

test("Natural replaced Relaxed: the list, its sample and the human voice rules", () => {
  expect(LEAD_MODES.map((mode) => mode.id)).toEqual(["default", "wingman", "straight", "colleague", "mission", "natural"])
  expect(LEAD_MODES.some((mode) => mode.id === "relaxed" || mode.name === "Relaxed")).toBe(false)
  const natural = LEAD_MODES.find((mode) => mode.id === "natural")
  expect(natural?.name).toBe("Natural")
  expect(natural?.examples).toContain(natural?.sample)
  expect(natural?.tone).toContain("No labels like")
  expect(natural?.tone).toContain("Stay quiet exactly as before")
  expect(modeId("relaxed")).toBe("natural")
  expect(modeId("chatty")).toBe("natural")
  expect(modeId("natural")).toBe("natural")
})
