import { expect, test } from "vitest"
import type { SettingsView } from "../../src/shared/got6Settings.js"
import { LEAD_MODE_BUTTONS, leadModeLabel, leadModeNow } from "../../web/src/leadModeChoice.js"

const view = (value: unknown, locked = false, lockedWhy: string | null = null) => ({ settings: [{ id: "leadPermissionMode", value, locked, lockedWhy }] }) as unknown as SettingsView

test("the lead's switch shows the saved mode, Ask when unknown, and nothing before settings load", () => {
  expect(leadModeNow(null)).toBeNull()
  expect(leadModeNow(view("auto"))).toEqual({ mode: "auto", locked: null })
  expect(leadModeNow(view("ask"))).toEqual({ mode: "ask", locked: null })
  expect(leadModeNow(view("other"))).toEqual({ mode: "ask", locked: null })
})

test("a locked setting says why", () => {
  expect(leadModeNow(view("ask", true, "Set by your team."))?.locked).toBe("Set by your team.")
  expect(leadModeNow(view("ask", true))?.locked).toBe("Locked.")
})

test("two short buttons: Ask and Auto", () => {
  expect(LEAD_MODE_BUTTONS.map((button) => button.label)).toEqual(["Ask", "Auto"])
})

test("the phone's label is the mode's word", () => {
  expect(leadModeLabel("ask")).toBe("Ask")
  expect(leadModeLabel("auto")).toBe("Auto")
})
