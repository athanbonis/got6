import type { ThemeDef, ThemeTokens } from "./themes.js"

// Gallery palettes: tokens only, mapped from each project's palette. Sources were read on 2026-12-05.
// Where a token is marked "derived" it is not the project's colour: it was moved just enough to pass AA.
// Gruvbox (morhetz/gruvbox) is left out: its README says "MIT/X11" but the repo has no licence file or copyright line to ship.

const make = (scheme: ThemeTokens["scheme"], radius: number, font: ThemeTokens["font"], colours: Omit<ThemeTokens, "scheme" | "radius" | "font">): ThemeTokens => ({ scheme, radius, font, ...colours })

// nordtheme/nord, src/nord.css, tag v0.2.0 (develop 1cef716). MIT.
// Needs ink is derived (darker than nord0).
const nord = make("dark", 10, "ui", { bg: "#2e3440", side: "#2e3440", panel: "#3b4252", surface2: "#434c5e", border: "#4c566a", text: "#eceff4", muted: "#d8dee9", accent: "#88c0d0", accentInk: "#2e3440", link: "#88c0d0", needs: "#d08770", needsInk: "#242933", success: "#a3be8c", warn: "#ebcb8b", danger: "#bf616a" })

// sainnhe/everforest, autoload/everforest.vim, tag v0.3.0 (master 85a86eb), medium contrast. MIT.
// Muted is derived (lighter than grey2).
const everforestDark = make("dark", 10, "ui", { bg: "#2d353b", side: "#232a2e", panel: "#343f44", surface2: "#3d484d", border: "#4f585e", text: "#d3c6aa", muted: "#acb8af", accent: "#a7c080", accentInk: "#232a2e", link: "#7fbbb3", needs: "#e69875", needsInk: "#232a2e", success: "#a7c080", warn: "#dbbc7f", danger: "#e67e80" })
// Same source. Surface2 (bg2), muted, accent, link, needs, success and warn are derived: the project's light colours are too pale for text.
const everforestLight = make("light", 10, "ui", { bg: "#fdf6e3", side: "#efebd4", panel: "#f4f0d9", surface2: "#efebd4", border: "#bdc3af", text: "#5c6a72", muted: "#55645c", accent: "#5c6a72", accentInk: "#fdf6e3", link: "#276b91", needs: "#b5530f", needsInk: "#fdf6e3", success: "#5f7a00", warn: "#8a6200", danger: "#f85552" })

// rose-pine/rose-pine-palette, palette.json, main 92af52b. MIT. Border is the palette's muted; success is foam.
const rosePine = make("dark", 10, "ui", { bg: "#191724", side: "#191724", panel: "#1f1d2e", surface2: "#26233a", border: "#6e6a86", text: "#e0def4", muted: "#908caa", accent: "#c4a7e7", accentInk: "#191724", link: "#9ccfd8", needs: "#eb6f92", needsInk: "#191724", success: "#9ccfd8", warn: "#f6c177", danger: "#eb6f92" })
// Same source, Dawn. Border, muted, needs, link and warn are derived (the palette's are too pale for AA).
const rosePineDawn = make("light", 10, "ui", { bg: "#faf4ed", side: "#f2e9e1", panel: "#fffaf3", surface2: "#f2e9e1", border: "#d9cfc6", text: "#464261", muted: "#655f80", accent: "#286983", accentInk: "#faf4ed", link: "#286983", needs: "#a8556d", needsInk: "#faf4ed", success: "#3f7f8a", warn: "#8a5a10", danger: "#b4637a" })

// rebelot/kanagawa.nvim, lua/kanagawa/colors.lua (Wave), master bb85e4b. MIT.
const kanagawa = make("dark", 10, "ui", { bg: "#1f1f28", side: "#181820", panel: "#2a2a37", surface2: "#363646", border: "#54546d", text: "#dcd7ba", muted: "#c8c093", accent: "#7e9cd8", accentInk: "#1f1f28", link: "#7fb4ca", needs: "#ffa066", needsInk: "#1f1f28", success: "#98bb6c", warn: "#e6c384", danger: "#e46876" })

// Got6's own: no third-party colours.
const matteBlack = make("dark", 8, "ui", { bg: "#0e0e0e", side: "#0a0a0a", panel: "#161616", surface2: "#1f1f1f", border: "#2e2e2e", text: "#e8e8e8", muted: "#a0a0a0", accent: "#e8e8e8", accentInk: "#0e0e0e", link: "#9db8d9", needs: "#ff8a4c", needsInk: "#1a0d06", success: "#7fd19b", warn: "#e3b04b", danger: "#ff7a70" })
const midnight = make("dark", 10, "ui", { bg: "#0b1220", side: "#080e1a", panel: "#111a2e", surface2: "#18233b", border: "#2a3856", text: "#e6ebf5", muted: "#9fb0cc", accent: "#6ea8ff", accentInk: "#0b1220", link: "#8ec5ff", needs: "#ffa05a", needsInk: "#1a0d06", success: "#6fd6a3", warn: "#e6b95c", danger: "#ff8080" })
const forest = make("dark", 10, "ui", { bg: "#101a14", side: "#0c140f", panel: "#16231b", surface2: "#1d2d23", border: "#2f4636", text: "#e4efe6", muted: "#a2b8a8", accent: "#7fd49a", accentInk: "#0c140f", link: "#9fd7e0", needs: "#f0a35e", needsInk: "#1a0d06", success: "#8fdca4", warn: "#e2c25a", danger: "#ff8a80" })
const paper = make("light", 6, "serif", { bg: "#f7f3e8", side: "#efe9da", panel: "#fffdf7", surface2: "#ece5d3", border: "#ddd4bd", text: "#2a2620", muted: "#5f5848", accent: "#2a2620", accentInk: "#f7f3e8", link: "#1f4e79", needs: "#b54708", needsInk: "#ffffff", success: "#2f6a4b", warn: "#7a5200", danger: "#a3221b" })
const ocean = make("light", 10, "ui", { bg: "#f2f8fb", side: "#e8f1f6", panel: "#ffffff", surface2: "#dfebf2", border: "#c4d6e2", text: "#10222e", muted: "#4a6272", accent: "#0b5f8a", accentInk: "#ffffff", link: "#0b5f8a", needs: "#b83d0e", needsInk: "#ffffff", success: "#1f7a54", warn: "#7a5200", danger: "#b3261e" })
const mono = make("light", 0, "ui", { bg: "#ffffff", side: "#f2f2f2", panel: "#fafafa", surface2: "#ebebeb", border: "#c8c8c8", text: "#111111", muted: "#555555", accent: "#111111", accentInk: "#ffffff", link: "#000000", needs: "#222222", needsInk: "#ffffff", success: "#3d3d3d", warn: "#555555", danger: "#000000" })

const entry = (id: string, name: string, credit: string | null, tokens: ThemeTokens): ThemeDef => ({ id, name, builtinCss: false, credit, tokens })

export const GALLERY: readonly ThemeDef[] = [
  entry("nord", "Nord", "nord", nord),
  entry("everforest-dark", "Everforest Dark", "everforest", everforestDark),
  entry("everforest-light", "Everforest Light", "everforest", everforestLight),
  entry("rose-pine", "Rosé Pine", "rose-pine", rosePine),
  entry("rose-pine-dawn", "Rosé Pine Dawn", "rose-pine", rosePineDawn),
  entry("kanagawa", "Kanagawa", "kanagawa", kanagawa),
  entry("matte-black", "Matte Black", null, matteBlack),
  entry("midnight", "Midnight", null, midnight),
  entry("forest", "Forest", null, forest),
  entry("paper", "Paper", null, paper),
  entry("ocean", "Ocean", null, ocean),
  entry("mono", "Mono", null, mono),
]

export const GALLERY_IDS: readonly string[] = GALLERY.map((theme) => theme.id)

export const GALLERY_CREDITS: readonly { key: string; text: string }[] = [
  { key: "nord", text: "Nord colours from nordtheme/nord (v0.2.0). MIT License, Copyright (c) 2016-present Sven Greb. Full text: third-party/nord-LICENSE.txt." },
  { key: "everforest", text: "Everforest colours from sainnhe/everforest (v0.3.0). MIT License, Copyright (c) 2019 sainnhe. Full text: third-party/everforest-LICENSE.txt." },
  { key: "rose-pine", text: "Rosé Pine and Rosé Pine Dawn colours from rose-pine/rose-pine-palette. MIT License, Copyright (c) mvllow. Full text: third-party/rose-pine-palette-LICENSE.txt." },
  { key: "kanagawa", text: "Kanagawa colours from rebelot/kanagawa.nvim. MIT License, Copyright (c) 2021 Tommaso Laurenzi. Full text: third-party/kanagawa.nvim-LICENSE.txt." },
]
