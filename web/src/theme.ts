import { isCustomThemeId } from "../../src/shared/customThemes.js"
import { themeById, themeVars, ALL_THEME_IDS } from "../../src/shared/themes.js"
import { customState, customThemeById } from "./customThemesStore.js"

export type Theme = string
// The quick picker in the profile bar keeps the three basics; the rest are in Settings.
export const THEMES: readonly Theme[] = ["system", "light", "dark"]

const STORAGE_KEY = "got6.theme"
const URL_PARAM = "theme"

function isTheme(value: string | null): value is Theme {
  return value === "system" || (value !== null && (ALL_THEME_IDS.includes(value) || isCustomThemeId(value)))
}

export function parseTheme(value: string | null): Theme {
  return isTheme(value) ? value : "system"
}

// The data-theme value: light and dark are pinned by the stylesheet, others also set properties.
export function themeAttribute(theme: Theme): string | null {
  return theme === "system" ? null : theme
}

// Lets a link preselect a theme (used for headless screenshots); the param is removed after load.
export function themeFromUrl(href: string): { theme: Theme | null; cleanUrl: string } | null {
  const url = new URL(href)
  if (!url.searchParams.has(URL_PARAM)) return null
  const value = url.searchParams.get(URL_PARAM)
  url.searchParams.delete(URL_PARAM)
  return { theme: isTheme(value) ? value : null, cleanUrl: `${url.pathname}${url.search}${url.hash}` }
}

// Storage can be blocked (private window, cleared site data); the app then follows the OS.
export function readTheme(): Theme {
  try {
    return parseTheme(window.localStorage.getItem(STORAGE_KEY))
  } catch {
    return "system"
  }
}

export function saveTheme(theme: Theme): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, theme)
  } catch {
    // Not persisted; the choice still applies for this visit.
  }
}

// The attribute set before render is the source of truth, so the picker matches even when storage is blocked.
export function currentTheme(): Theme {
  return parseTheme(document.documentElement.getAttribute("data-theme"))
}

let appliedVars: string[] = []

export function applyTheme(chosen: Theme): void {
  const root = document.documentElement
  for (const name of appliedVars) root.style.removeProperty(name)
  appliedVars = []
  root.style.removeProperty("color-scheme")
  const custom = isCustomThemeId(chosen) ? customThemeById(chosen) : null
  // A custom theme that is gone (deleted) falls back to the OS once the list is known.
  const theme = isCustomThemeId(chosen) && custom === null && customState().loaded ? "system" : chosen
  const attribute = themeAttribute(theme)
  if (attribute === null) return root.removeAttribute("data-theme")
  root.setAttribute("data-theme", attribute)
  const def = custom ?? themeById(theme)
  if (def === null) return
  root.style.setProperty("color-scheme", def.tokens.scheme)
  if ("builtinCss" in def && def.builtinCss) return
  for (const [name, value] of Object.entries(themeVars(def.tokens))) {
    root.style.setProperty(name, value)
    appliedVars.push(name)
  }
}
