import { isRecord } from "./guards.js"
import { AA, COLOUR_KEYS, contrastFailures, contrastRatio, validateTokens, type ColourKey, type ContrastCheck, type ThemeTokens } from "./themes.js"

// The owner's own themes: tokens only, like every theme. These helpers are shared by the Settings page, the routes and the lead's make_theme.

export const MAX_CUSTOM_THEMES = 20
// Drafts the lead made and the owner has not kept or deleted; they count in the 20.
export const MAX_DRAFTS = 5
export const MAX_THEME_NAME = 40
export const THEME_BODY_LIMIT = 4096
const MAX_PASTED = 200

export interface CustomTheme {
  id: string
  name: string
  tokens: ThemeTokens
  // Made by the lead and not yet kept by the owner.
  draft: boolean
  createdAt: string
}

const CUSTOM_ID = /^custom-[0-9a-f]{8}$/

export function isCustomThemeId(value: unknown): value is string {
  return typeof value === "string" && CUSTOM_ID.test(value)
}

export function checkThemeName(value: unknown): string | null {
  if (typeof value !== "string") return null
  const name = value.trim()
  // eslint-disable-next-line no-control-regex
  return name === "" || name.length > MAX_THEME_NAME || /[\u0000-\u001f\u007f]/.test(name) ? null : name
}

const HEX_AT = "#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{3})(?![0-9a-zA-Z_])"

function plainHex(raw: string): string {
  const digits = raw.slice(1).toLowerCase()
  if (digits.length === 3) return `#${[...digits].map((digit) => digit + digit).join("")}`
  return `#${digits.slice(0, 6)}`
}

// Hex colours (#rgb, #rrggbb, #rrggbbaa without the alpha) found anywhere in the text, in order. Everything else is ignored.
export function parsePastedColours(text: string): string[] {
  return [...text.matchAll(new RegExp(HEX_AT, "g"))].slice(0, MAX_PASTED).map((match) => plainHex(match[0]))
}

const ALIASES: Readonly<Record<string, ColourKey>> = { background: "bg", foreground: "text", fg: "text", sidebar: "side", error: "danger" }
const KEYS_BY_NAME = new Map<string, ColourKey>([...COLOUR_KEYS.map((key): [string, ColourKey] => [key.toLowerCase(), key]), ...Object.entries(ALIASES)])

function keyNamed(before: string): ColourKey | null {
  const name = /([A-Za-z][\w-]*)["']?\s*[:=]\s*["']?$/.exec(before.slice(-48))?.[1]
  return name === undefined ? null : (KEYS_BY_NAME.get(name.toLowerCase().replace(/[-_]/g, "")) ?? null)
}

export interface Pasted {
  tokens: ThemeTokens
  // The tokens the paste changed.
  set: ColourKey[]
}

// Puts pasted colours into the tokens. A colour with a token's name before it ("--bg: #101010", "text": "#eee") goes to that token;
// the others fill the tokens still unset, in the order of the editor (bg, side, panel ...). Radius and font are left alone.
export function applyPaste(tokens: ThemeTokens, text: string): Pasted {
  const named = new Map<ColourKey, string>()
  const loose: string[] = []
  for (const match of [...text.matchAll(new RegExp(HEX_AT, "g"))].slice(0, MAX_PASTED)) {
    const key = keyNamed(text.slice(0, match.index))
    if (key !== null && !named.has(key)) named.set(key, plainHex(match[0]))
    else loose.push(plainHex(match[0]))
  }
  const next = { ...tokens }
  const set: ColourKey[] = []
  const free = COLOUR_KEYS.filter((key) => !named.has(key))
  for (const [key, colour] of named) {
    next[key] = colour
    set.push(key)
  }
  for (const [at, colour] of loose.entries()) {
    const key = free[at]
    if (key === undefined) break
    next[key] = colour
    set.push(key)
  }
  if (set.length === 0) return { tokens, set }
  if (set.includes("bg")) next.scheme = contrastRatio(next.bg, "#000000") > contrastRatio(next.bg, "#ffffff") ? "light" : "dark"
  return { tokens: next, set: COLOUR_KEYS.filter((key) => set.includes(key)) }
}

function mix(from: string, to: string, share: number): string {
  const channel = (hex: string, at: number): number => parseInt(hex.slice(at, at + 2), 16)
  const part = (at: number): string =>
    Math.round(channel(from, at) + (channel(to, at) - channel(from, at)) * share)
      .toString(16)
      .padStart(2, "0")
  return `#${part(1)}${part(3)}${part(5)}`
}

// The nearest colour toward white or black (whichever has more room) that makes the pair pass; null when none does.
function nearestPassing(fg: string, bg: string): string | null {
  const target = contrastRatio(bg, "#000000") > contrastRatio(bg, "#ffffff") ? "#000000" : "#ffffff"
  for (let step = 1; step <= 20; step += 1) {
    const colour = mix(fg, target, step / 20)
    if (contrastRatio(colour, bg) >= AA) return colour
  }
  return null
}

// What to do about a failing pair, in one line; empty when it passes.
export function fixHint(tokens: ThemeTokens, check: ContrastCheck): string {
  if (check.pass) return ""
  const colour = nearestPassing(tokens[check.fg], tokens[check.bg])
  return colour === null ? `Change ${check.fg} or ${check.bg}: no shade of ${check.fg} is readable on it.` : `Change ${check.fg} to about ${colour}, or change ${check.bg}.`
}

export type CustomCheck = { ok: true; name: string; tokens: ThemeTokens } | { ok: false; error: string }

const TOKEN_KEYS: readonly string[] = [...COLOUR_KEYS, "scheme", "radius", "font"]
const refuse = (error: string): CustomCheck => ({ ok: false, error })

// A name and tokens from the owner or the lead: exactly those two keys, tokens with only token keys, valid values and AA.
// A failing pair is named so it can be fixed.
export function checkCustomTheme(input: unknown): CustomCheck {
  if (!isRecord(input)) return refuse("Send { name, tokens }.")
  if (Object.keys(input).some((key) => key !== "name" && key !== "tokens")) return refuse("Only name and tokens are allowed.")
  const name = checkThemeName(input.name)
  if (name === null) return refuse(`name: 1 to ${MAX_THEME_NAME} plain characters.`)
  const raw = input.tokens
  if (!isRecord(raw)) return refuse("tokens: an object of token values.")
  const unknown = Object.keys(raw).find((key) => !TOKEN_KEYS.includes(key))
  if (unknown !== undefined) return refuse(`tokens: unknown key "${unknown.slice(0, 30)}". Allowed: ${TOKEN_KEYS.join(", ")}.`)
  const tokens = validateTokens(raw)
  if (tokens === null) return refuse("tokens: every colour is #rrggbb, scheme is light or dark, radius is a whole number 0 to 24, font is ui or serif.")
  const failing = contrastFailures(tokens)
  if (failing.length > 0) return refuse(`Not readable enough (WCAG AA, ${AA}:1): ${failing.map((failure) => `${failure.pair} ${failure.ratio.toFixed(1)}`).join(", ")}.`)
  return { ok: true, name, tokens }
}
