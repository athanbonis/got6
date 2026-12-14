import { expect, test } from "vitest"
import { extraRows, leadPermissionCards, settingNow, notifyText, reloadForVoice, VOICE_AVAILABLE } from "../../web/src/welcomeExtras.js"

test("the voice row comes first in the extras", () => {
  expect(VOICE_AVAILABLE).toBe(true)
  expect(extraRows()).toEqual(["voice", "notifications", "accounts"])
  expect(extraRows(false)).toEqual(["notifications", "accounts"])
})

test("the notifications line says plainly where it stands", () => {
  expect(notifyText("granted", true)).toContain("On")
  expect(notifyText("granted", false)).toContain("Off")
  expect(notifyText("denied", true)).toContain("Blocked")
  expect(notifyText("unsupported", false)).toContain("Not available")
  expect(notifyText("default", false)).toContain("Off")
})

test("a setting reads as its default until settings load, and shows a policy lock", () => {
  expect(settingNow(null, "leadMode")).toEqual({ value: "straight", locked: false })
  const view = { tokensToday: null, settings: [{ id: "theme" as const, value: "got6-dark", source: "policy" as const, locked: true, lockedWhy: "Set by your company." }] }
  expect(settingNow(view, "theme")).toEqual({ value: "got6-dark", locked: true })
})

test("setup reloads the page on close only when voice was turned on during it", () => {
  expect(reloadForVoice(false, true)).toBe(true)
  expect(reloadForVoice(true, true)).toBe(false)
  expect(reloadForVoice(false, false)).toBe(false)
  expect(reloadForVoice(null, true)).toBe(false)
})

test("setup offers the lead's Ask and Auto modes, with the saved one pressed", () => {
  expect(leadPermissionCards("ask").map((card) => [card.id, card.pressed])).toEqual([["ask", true], ["auto", false]])
  expect(leadPermissionCards("auto").map((card) => [card.id, card.pressed])).toEqual([["ask", false], ["auto", true]])
  // Anything unexpected reads as the safer Ask.
  expect(leadPermissionCards(undefined).find((card) => card.pressed)?.id).toBe("ask")
  expect(settingNow(null, "leadPermissionMode").value).toBe("ask")
})
