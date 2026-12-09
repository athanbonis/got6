import { isRecord } from "./guards.js"
import { httpsLink, plainLine } from "./panelText.js"

// Extensions (beta): the optional panel fields that shape a richer panel. Each is checked and capped; a panel without them
// renders as before. Got6 still draws a fixed shape: plain text, https links, fixed tones.

export const CHIP_TONES = ["ok", "warn", "bad", "info", "muted"] as const
export type ChipTone = (typeof CHIP_TONES)[number]
// high: cards; normal: rows; low: folded.
export const GROUP_EMPHASIS = ["high", "normal", "low"] as const
export type GroupEmphasis = (typeof GROUP_EMPHASIS)[number]

const MAX_REF = 40
const MAX_LINKS = 3
const MAX_KIND = 20
const MAX_OPEN = 30
const MAX_AGE = 20
const MAX_QUOTES = 3
const MAX_WHO = 40
const MAX_QUOTE = 200
const MAX_CHIP_LABEL = 20
export const MAX_CHIPS = 6
const MAX_CHIP_TEXT = 40
const MAX_SUBTITLE = 200
const MAX_COUNT_TEXT = 30
const MAX_COUNTS = 4
const MAX_COUNT = 999
const MAX_STRIP_ENTRIES = 8
const MAX_STRIP_LABEL = 20
const MAX_STRIP_LEAD = 12
const MAX_STRIP_TEXT = 80
const MAX_STRIP_FLAG = 40
const MAX_FOLD = 50

export interface PanelChip {
  text: string
  tone: ChipTone
  // Short word before the text ("CI" in "CI failing").
  label?: string
}

export interface PanelLink {
  text: string
  url: string
}

// Someone's words the owner must answer: who, where (may be empty) and what.
export interface PanelQuote {
  who: string
  where: string
  text: string
}

// A short line of the day above the groups ("Today: 10:00 Standup ..."): lead is bold (a time), flag needs action.
export interface PanelStrip {
  label: string
  entries: { lead: string; text: string; flag: string }[]
}

// One count in the counts strip, as the extension words it; group links it to a group when it names one.
export interface PanelCount {
  n: number
  text: string
  high: boolean
  group: string | null
}

export interface ItemExtras {
  ref?: string
  links?: PanelLink[]
  tone?: ChipTone
  kind?: string
  age?: string
  quotes?: PanelQuote[]
  // Label of a filled button that opens the item's link ("Open incident"); shown only when the item has a link.
  open?: string
}

export interface GroupExtras {
  emphasis?: GroupEmphasis
  // Words after the number in the counts strip ("need you"); the title when not given.
  count?: string
  // Items the extension left out; shown as "+N more" and counted.
  more?: number
  // Folded when it has more items than this.
  fold?: number
}

export interface PanelExtras {
  subtitle?: string
  strip?: PanelStrip
  counts?: PanelCount[]
}

export const isTone = (value: unknown): value is ChipTone => typeof value === "string" && (CHIP_TONES as readonly string[]).includes(value)
const isEmphasis = (value: unknown): value is GroupEmphasis => typeof value === "string" && (GROUP_EMPHASIS as readonly string[]).includes(value)

// A plain line of up to max, or null when missing or empty.
function text(value: unknown, max: number): string | null {
  if (typeof value !== "string") return null
  const line = plainLine(value, max)
  return line === "" ? null : line
}

const count = (value: unknown, max: number): number | null => (typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= max ? value : null)

function parseLink(value: unknown): PanelLink | null {
  if (!isRecord(value)) return null
  const label = text(value.text, MAX_REF)
  const url = httpsLink(value.url)
  return label === null || url === null ? null : { text: label, url }
}

function parseQuote(value: unknown): PanelQuote | null {
  if (!isRecord(value)) return null
  const who = text(value.who, MAX_WHO)
  const said = text(value.text, MAX_QUOTE)
  return who === null || said === null ? null : { who, where: text(value.where, MAX_WHO) ?? "", text: said }
}

function list<T>(value: unknown, max: number, parse: (entry: unknown) => T | null): T[] {
  return (Array.isArray(value) ? value.slice(0, max * 2) : []).map(parse).filter((entry): entry is T => entry !== null).slice(0, max)
}

// Only the fields that are there and good.
export function parseItemExtras(value: Record<string, unknown>): ItemExtras {
  const extras: ItemExtras = {}
  const ref = text(value.ref, MAX_REF)
  if (ref !== null) extras.ref = ref
  const links = list(value.links, MAX_LINKS, parseLink)
  if (links.length > 0) extras.links = links
  if (isTone(value.tone)) extras.tone = value.tone
  const kind = text(value.kind, MAX_KIND)
  if (kind !== null) extras.kind = kind
  const age = text(value.age, MAX_AGE)
  if (age !== null) extras.age = age
  const quotes = list(value.quotes, MAX_QUOTES, parseQuote)
  if (quotes.length > 0) extras.quotes = quotes
  const open = text(value.open, MAX_OPEN)
  if (open !== null) extras.open = open
  return extras
}

export function parseChipLabel(value: unknown): string | null {
  return text(value, MAX_CHIP_LABEL)
}

// A chip of plain capped text; an unknown tone is muted.
export function parseChip(value: unknown): PanelChip | null {
  if (!isRecord(value)) return null
  const said = text(value.text, MAX_CHIP_TEXT)
  const label = parseChipLabel(value.label)
  return said === null ? null : { text: said, tone: isTone(value.tone) ? value.tone : "muted", ...(label === null ? {} : { label }) }
}

export const isChip = (chip: unknown): boolean => isRecord(chip) && typeof chip.text === "string" && isTone(chip.tone) && (chip.label === undefined || typeof chip.label === "string")

export function parseGroupExtras(value: Record<string, unknown>): GroupExtras {
  const extras: GroupExtras = {}
  if (isEmphasis(value.emphasis)) extras.emphasis = value.emphasis
  const words = text(value.count, MAX_COUNT_TEXT)
  if (words !== null) extras.count = words
  const more = count(value.more, MAX_COUNT)
  if (more !== null && more > 0) extras.more = more
  const fold = count(value.fold, MAX_FOLD)
  if (fold !== null) extras.fold = fold
  return extras
}

function parseStrip(value: unknown): PanelStrip | null {
  if (!isRecord(value)) return null
  const entries = list(value.entries, MAX_STRIP_ENTRIES, (entry) => {
    if (!isRecord(entry)) return null
    const said = text(entry.text, MAX_STRIP_TEXT)
    return said === null ? null : { lead: text(entry.lead, MAX_STRIP_LEAD) ?? "", text: said, flag: text(entry.flag, MAX_STRIP_FLAG) ?? "" }
  })
  return entries.length === 0 ? null : { label: text(value.label, MAX_STRIP_LABEL) ?? "", entries }
}

function parseCount(value: unknown, groups: readonly string[]): PanelCount | null {
  if (!isRecord(value)) return null
  const n = count(value.n, MAX_COUNT)
  const words = text(value.text, MAX_COUNT_TEXT)
  if (n === null || words === null) return null
  return { n, text: words, high: value.high === true, group: typeof value.group === "string" && groups.includes(value.group) ? value.group : null }
}

export function parsePanelExtras(value: Record<string, unknown>, groups: readonly string[]): PanelExtras {
  const extras: PanelExtras = {}
  const subtitle = text(value.subtitle, MAX_SUBTITLE)
  if (subtitle !== null) extras.subtitle = subtitle
  const strip = parseStrip(value.strip)
  if (strip !== null) extras.strip = strip
  const counts = list(value.counts, MAX_COUNTS, (entry) => parseCount(entry, groups))
  if (counts.length > 0) extras.counts = counts
  return extras
}

// Page-side shape checks of what the server sent; missing is fine.
const optional = (value: unknown, check: (value: unknown) => boolean): boolean => value === undefined || check(value)
const isString = (value: unknown): boolean => typeof value === "string"
const everyRecord = (value: unknown, check: (entry: Record<string, unknown>) => boolean): boolean => Array.isArray(value) && value.every((entry) => isRecord(entry) && check(entry))

export function isItemExtras(item: Record<string, unknown>): boolean {
  return (
    optional(item.ref, isString) &&
    optional(item.links, (links) => everyRecord(links, (link) => typeof link.text === "string" && typeof link.url === "string")) &&
    optional(item.tone, isTone) &&
    optional(item.kind, isString) &&
    optional(item.age, isString) &&
    optional(item.open, isString) &&
    optional(item.quotes, (quotes) => everyRecord(quotes, (quote) => typeof quote.who === "string" && typeof quote.where === "string" && typeof quote.text === "string"))
  )
}

export function isGroupExtras(group: Record<string, unknown>): boolean {
  return optional(group.emphasis, isEmphasis) && optional(group.count, isString) && optional(group.more, (n) => typeof n === "number") && optional(group.fold, (n) => typeof n === "number")
}

export function isPanelExtras(view: Record<string, unknown>): boolean {
  return (
    optional(view.subtitle, isString) &&
    optional(view.strip, (strip) => isRecord(strip) && typeof strip.label === "string" && everyRecord(strip.entries, (entry) => typeof entry.lead === "string" && typeof entry.text === "string" && typeof entry.flag === "string")) &&
    optional(view.counts, (counts) => everyRecord(counts, (entry) => typeof entry.n === "number" && typeof entry.text === "string" && typeof entry.high === "boolean" && (entry.group === null || typeof entry.group === "string")))
  )
}
