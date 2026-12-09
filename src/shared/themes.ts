// Themes are tokens only: validated colours, a radius and a font from an allowlist. Never CSS text or scripts.
// Community values come from .superpowers/design/theme-sources.md (Catppuccin: MIT, Tokyo Night: Apache-2.0); the gallery is in galleryThemes.ts.

import { GALLERY, GALLERY_CREDITS } from "./galleryThemes.js"

export const FONTS = {
  ui: 'Lato, "Segoe UI Variable Text", "Segoe UI", system-ui, -apple-system, Roboto, sans-serif',
  serif: 'Charter, "Iowan Old Style", "Sitka Text", Cambria, Georgia, serif',
} as const
export type FontKey = keyof typeof FONTS

export interface ThemeTokens {
  scheme: "light" | "dark"
  bg: string
  side: string
  panel: string
  surface2: string
  border: string
  text: string
  muted: string
  accent: string
  accentInk: string
  link: string
  needs: string
  needsInk: string
  success: string
  warn: string
  danger: string
  radius: number
  font: FontKey
}

export interface ThemeDef {
  id: string
  name: string
  // Got6's own two keep their stylesheet values; only the others set properties.
  builtinCss: boolean
  credit: string | null
  tokens: ThemeTokens
}

const got6Light: ThemeTokens = { scheme: "light", bg: "#fbfaf7", side: "#f6f4ef", panel: "#ffffff", surface2: "#f1eee8", border: "#e7e3da", text: "#1d1c1a", muted: "#5e5a52", accent: "#1d1c1a", accentInk: "#fbfaf7", link: "#2d4a6e", needs: "#c2410c", needsInk: "#ffffff", success: "#2f6a4b", warn: "#80540a", danger: "#a3221b", radius: 10, font: "ui" }
const got6Dark: ThemeTokens = { scheme: "dark", bg: "#151513", side: "#121211", panel: "#1b1b19", surface2: "#232220", border: "#2b2a27", text: "#ecebe6", muted: "#a39f96", accent: "#ecebe6", accentInk: "#151513", link: "#a9c1e0", needs: "#f08a5d", needsInk: "#1a0d06", success: "#8fcca8", warn: "#e0b05a", danger: "#ff8a80", radius: 10, font: "ui" }

export const THEMES: readonly ThemeDef[] = [
  { id: "light", name: "Got6 Light", builtinCss: true, credit: null, tokens: got6Light },
  { id: "dark", name: "Got6 Dark", builtinCss: true, credit: null, tokens: got6Dark },
  {
    id: "catppuccin-mocha",
    name: "Catppuccin Mocha",
    builtinCss: false,
    credit: "catppuccin",
    tokens: { scheme: "dark", bg: "#1e1e2e", side: "#181825", panel: "#313244", surface2: "#313244", border: "#45475a", text: "#cdd6f4", muted: "#a6adc8", accent: "#cba6f7", accentInk: "#1e1e2e", link: "#89b4fa", needs: "#fab387", needsInk: "#1e1e2e", success: "#a6e3a1", warn: "#f9e2af", danger: "#f38ba8", radius: 10, font: "ui" },
  },
  {
    id: "catppuccin-latte",
    name: "Catppuccin Latte",
    builtinCss: false,
    credit: "catppuccin",
    tokens: { scheme: "light", bg: "#eff1f5", side: "#e6e9ef", panel: "#e6e9ef", surface2: "#dce0e8", border: "#bcc0cc", text: "#4c4f69", muted: "#5c5f77", accent: "#8839ef", accentInk: "#eff1f5", link: "#8839ef", needs: "#d20f39", needsInk: "#eff1f5", success: "#40a02b", warn: "#df8e1d", danger: "#d20f39", radius: 10, font: "ui" },
  },
  {
    id: "tokyo-night",
    name: "Tokyo Night",
    builtinCss: false,
    credit: "tokyo-night",
    tokens: { scheme: "dark", bg: "#1a1b26", side: "#16161e", panel: "#292e42", surface2: "#3b4261", border: "#414868", text: "#c0caf5", muted: "#a9b1d6", accent: "#7aa2f7", accentInk: "#1a1b26", link: "#7dcfff", needs: "#ff9e64", needsInk: "#1a1b26", success: "#9ece6a", warn: "#e0af68", danger: "#f7768e", radius: 10, font: "ui" },
  },
  {
    id: "high-contrast",
    name: "High contrast",
    builtinCss: false,
    credit: null,
    tokens: { scheme: "dark", bg: "#000000", side: "#000000", panel: "#0a0a0a", surface2: "#1a1a1a", border: "#ffffff", text: "#ffffff", muted: "#d0d0d0", accent: "#ffd400", accentInk: "#000000", link: "#7ab8ff", needs: "#ffd400", needsInk: "#000000", success: "#3dff8b", warn: "#ffd400", danger: "#ff7b7b", radius: 2, font: "ui" },
  },
]

export const THEME_IDS: readonly string[] = THEMES.map((theme) => theme.id)

// Built in first, then the gallery (src/shared/galleryThemes.ts).
export const ALL_THEMES: readonly ThemeDef[] = [...THEMES, ...GALLERY]
export const ALL_THEME_IDS: readonly string[] = ALL_THEMES.map((theme) => theme.id)

export function themeById(id: string): ThemeDef | null {
  return ALL_THEMES.find((theme) => theme.id === id) ?? null
}

const HEX = /^#[0-9a-f]{6}$/
export const COLOUR_KEYS = ["bg", "side", "panel", "surface2", "border", "text", "muted", "accent", "accentInk", "link", "needs", "needsInk", "success", "warn", "danger"] as const
export type ColourKey = (typeof COLOUR_KEYS)[number]

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

// Tokens as stored data, or null when a colour is not #rrggbb, the radius is out of range or the font is not allowed.
export function validateTokens(value: unknown): ThemeTokens | null {
  if (!isRecord(value)) return null
  const { scheme, radius, font } = value
  if (scheme !== "light" && scheme !== "dark") return null
  if (typeof radius !== "number" || !Number.isInteger(radius) || radius < 0 || radius > 24) return null
  if (font !== "ui" && font !== "serif") return null
  const colours = new Map<string, string>()
  for (const key of COLOUR_KEYS) {
    const colour = value[key]
    if (typeof colour !== "string" || !HEX.test(colour)) return null
    colours.set(key, colour)
  }
  const pick = (key: (typeof COLOUR_KEYS)[number]): string => colours.get(key) ?? "#000000"
  return {
    scheme,
    radius,
    font,
    bg: pick("bg"),
    side: pick("side"),
    panel: pick("panel"),
    surface2: pick("surface2"),
    border: pick("border"),
    text: pick("text"),
    muted: pick("muted"),
    accent: pick("accent"),
    accentInk: pick("accentInk"),
    link: pick("link"),
    needs: pick("needs"),
    needsInk: pick("needsInk"),
    success: pick("success"),
    warn: pick("warn"),
    danger: pick("danger"),
  }
}

function channel(hex: string, at: number): number {
  const value = parseInt(hex.slice(at, at + 2), 16) / 255
  return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4
}

function luminance(hex: string): number {
  return 0.2126 * channel(hex, 1) + 0.7152 * channel(hex, 3) + 0.0722 * channel(hex, 5)
}

// WCAG contrast ratio of two #rrggbb colours.
export function contrastRatio(a: string, b: string): number {
  const first = luminance(a)
  const second = luminance(b)
  return (Math.max(first, second) + 0.05) / (Math.min(first, second) + 0.05)
}

export const AA = 4.5

export interface ContrastFailure {
  pair: string
  ratio: number
}

export interface ContrastCheck extends ContrastFailure {
  // The text or ink token, and the one it sits on.
  fg: ColourKey
  bg: ColourKey
  pass: boolean
}

// Body text (text and muted) on every background, and ink on the accent and needs buttons: every pair, passing or not.
export function contrastChecks(tokens: ThemeTokens): ContrastCheck[] {
  const pairs: [ColourKey, ColourKey][] = []
  for (const bg of ["bg", "side", "panel", "surface2"] as const) pairs.push(["text", bg], ["muted", bg])
  pairs.push(["accentInk", "accent"], ["needsInk", "needs"], ["link", "bg"])
  return pairs.map(([fg, bg]) => {
    const ratio = contrastRatio(tokens[fg], tokens[bg])
    return { pair: `${fg} on ${bg}`, fg, bg, ratio, pass: ratio >= AA }
  })
}

export function contrastFailures(tokens: ThemeTokens): ContrastFailure[] {
  return contrastChecks(tokens)
    .filter((check) => !check.pass)
    .map(({ pair, ratio }) => ({ pair, ratio }))
}

// The CSS custom properties a theme sets. Values come from validated tokens only.
export function themeVars(tokens: ThemeTokens): Record<string, string> {
  return {
    "--bg": tokens.bg,
    "--text": tokens.text,
    "--muted": tokens.muted,
    "--side-bg": tokens.side,
    "--side-active": tokens.surface2,
    "--panel": tokens.panel,
    "--surface-2": tokens.surface2,
    "--border": tokens.border,
    "--line-strong": tokens.border,
    "--hover": tokens.surface2,
    "--accent": tokens.accent,
    "--accent-ink": tokens.accentInk,
    "--focus": tokens.accent,
    "--badge-bg": tokens.accent,
    "--badge-text": tokens.accentInk,
    "--me-bg": tokens.accent,
    "--me-ink": tokens.accentInk,
    "--link": tokens.link,
    "--mention-text": tokens.link,
    "--mention-bg": tokens.surface2,
    "--needs": tokens.needs,
    "--needs-ink": tokens.needsInk,
    "--needs-text": tokens.needs,
    "--needs-ring": tokens.needs,
    "--needs-soft": tokens.surface2,
    "--needs-line": tokens.border,
    "--working": tokens.success,
    "--working-text": tokens.success,
    "--warn-text": tokens.warn,
    "--warm": tokens.warn,
    "--error": tokens.danger,
    "--banner-bg": tokens.surface2,
    "--banner-text": tokens.warn,
    "--code-bg": tokens.side,
    "--av-bg": tokens.surface2,
    "--av-ink": tokens.text,
    "--radius": `${tokens.radius}px`,
    "--radius-sm": `${Math.max(2, Math.round(tokens.radius * 0.7))}px`,
    "--font-ui": FONTS[tokens.font],
  }
}

export const CREDITS: readonly { key: string; text: string }[] = [
  { key: "catppuccin", text: "Catppuccin Mocha and Latte colours from catppuccin/palette. MIT License, Copyright (c) 2021 Catppuccin. Full text: third-party/catppuccin-palette-LICENSE.txt." },
  { key: "tokyo-night", text: "Tokyo Night colours from folke/tokyonight.nvim, used unchanged. Licensed under the Apache License, Version 2.0 (https://www.apache.org/licenses/LICENSE-2.0). Full text: third-party/tokyonight.nvim-LICENSE.txt." },
  ...GALLERY_CREDITS,
]
