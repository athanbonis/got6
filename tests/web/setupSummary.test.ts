import { expect, test } from "vitest"
import { displayNameProblem, extrasSummary, isDarkTheme, lookSummary, themeName } from "../../web/src/setupSummary.js"
import { themeById } from "../../src/shared/themes.js"

const none = () => null

test("the look line names the picks, with no empty parts", () => {
  expect(lookSummary({ name: " sam ", permission: "ask", mode: "straight", theme: "system", custom: none })).toBe("sam · Ask first · Straight shooter · System theme")
  expect(lookSummary({ name: "", permission: "auto", mode: "chatty", theme: "dark", custom: none })).toBe("Auto · Relaxed · Got6 Dark theme")
})

test("themes: a custom one by its own name, a gone one as System, and dark follows the theme before the computer", () => {
  const nord = themeById("nord")
  if (nord === null) throw new Error("nord is gone")
  const custom = (id: string) => (id === "custom-0a1b2c3d" ? { name: "Mine", tokens: { ...nord.tokens, scheme: "dark" as const } } : null)
  expect(themeName("nord", none)).toBe("Nord")
  expect(themeName("custom-0a1b2c3d", custom)).toBe("Mine")
  expect(themeName("custom-deadbeef", custom)).toBe("System")
  expect(isDarkTheme("light", none, true)).toBe(false)
  expect(isDarkTheme("dark", none, false)).toBe(true)
  expect(isDarkTheme("custom-0a1b2c3d", custom, false)).toBe(true)
  expect(isDarkTheme("system", none, true)).toBe(true)
  expect(isDarkTheme("custom-deadbeef", custom, false)).toBe(false)
})

test("the extras line is All off, or names what is on", () => {
  expect(extrasSummary({ voice: false, notifications: false, accounts: false })).toBe("All off")
  expect(extrasSummary({ voice: true, notifications: false, accounts: true })).toBe("Voice input, Multiple accounts on")
})

test("a display name may be empty, not too long", () => {
  expect(displayNameProblem("  ")).toBeNull()
  expect(displayNameProblem("sam")).toBeNull()
  expect(displayNameProblem("x".repeat(41))).not.toBeNull()
})
