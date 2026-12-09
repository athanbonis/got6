import { expect, test } from "vitest"
import { checkSettingValue, isSettingId, SETTING_DEFAULTS } from "../../src/shared/got6Settings.js"
import { awayMs, DEFAULT_AWAY_MINUTES } from "../../src/shared/standSettings.js"

test("only the four away times are stored", () => {
  expect(checkSettingValue("awayMinutes", "60")).toBe("60")
  expect(checkSettingValue("awayMinutes", "45")).toBeNull()
  expect(checkSettingValue("awayMinutes", 60)).toBeNull()
})

test("an old stored whereWeStand is not a setting any more",()=>{
  expect(isSettingId("whereWeStand")).toBe(false)
  expect(SETTING_DEFAULTS).not.toHaveProperty("whereWeStand")
})

test("the away time in ms, 30 minutes when the value is not one of the four", () => {
  expect(awayMs("15")).toBe(15 * 60_000)
  expect(awayMs("120")).toBe(120 * 60_000)
  expect(awayMs("7")).toBe(DEFAULT_AWAY_MINUTES * 60_000)
  expect(awayMs(undefined)).toBe(30 * 60_000)
})
