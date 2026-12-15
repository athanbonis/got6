import { checkDisplayName } from "../../src/shared/displayName.js"
import { isCustomThemeId } from "../../src/shared/customThemes.js"
import type { SettingValue } from "../../src/shared/got6Settings.js"
import { LEAD_MODES, modeId } from "../../src/shared/leadModes.js"
import { themeById, type ThemeDef } from "../../src/shared/themes.js"
import { leadPermissionCards } from "./welcomeExtras.js"

// The one-line summaries of Setup's folded sections, and the theme facts they need.

// The themes shown at once; the rest sit behind "More".
export const FIRST_THEMES: readonly { id: string; name: string }[] = [
  { id: "system", name: "System" },
  { id: "light", name: "Got6 Light" },
  { id: "dark", name: "Got6 Dark" },
]

type CustomLookup = (id: string) => { name: string; tokens: ThemeDef["tokens"] } | null

function themeOf(id: SettingValue, custom: CustomLookup): { name: string; tokens: ThemeDef["tokens"] } | null {
  if (typeof id !== "string" || id === "system") return null
  return isCustomThemeId(id) ? custom(id) : themeById(id)
}

export function themeName(id: SettingValue, custom: CustomLookup): string {
  return FIRST_THEMES.find((theme) => theme.id === id)?.name ?? themeOf(id, custom)?.name ?? "System"
}

// Whether the page is dark now, for marks that come in two colours. No theme of its own: the computer's choice.
export function isDarkTheme(id: SettingValue, custom: CustomLookup, systemDark: boolean): boolean {
  const theme = themeOf(id, custom)
  return theme === null ? systemDark : theme.tokens.scheme === "dark"
}

export function lookSummary(input: { name: string; permission: SettingValue; mode: SettingValue; theme: SettingValue; custom: CustomLookup }): string {
  const permission = leadPermissionCards(input.permission).find((card) => card.pressed)?.name
  const mode = LEAD_MODES.find((lead) => lead.id === modeId(input.mode))?.name
  const parts = [input.name.trim(), permission, mode, `${themeName(input.theme, input.custom)} theme`]
  return parts.filter((part) => part !== undefined && part !== "").join(" · ")
}

export function extrasSummary(on: { voice: boolean; notifications: boolean; accounts: boolean }): string {
  const names = [...(on.voice ? ["Voice input"] : []), ...(on.notifications ? ["Notifications"] : []), ...(on.accounts ? ["Multiple accounts"] : [])]
  return names.length === 0 ? "All off" : `${names.join(", ")} on`
}

// An empty name is fine: Got6 then uses the computer's user name.
export function displayNameProblem(name: string): string | null {
  const trimmed = name.trim()
  return trimmed === "" || checkDisplayName(trimmed) !== null ? null : "Use 1 to 40 visible characters, no line breaks."
}
