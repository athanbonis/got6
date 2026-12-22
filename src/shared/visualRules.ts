// Visual check rules: pure. The browser only reports facts about a page (see server/gates/visualCollector.ts);
// everything that decides an error, a warning or a number is here, so it is tested without a browser.

export type Severity = "error" | "warn"
export interface Issue {
  sev: Severity
  code: string
  msg: string
  at?: string
  count?: number
}

// Sources: WCAG 2.2 1.4.3 (4.5, large 3), 1.4.10 (no sideways scroll), 2.5.8 (24 px target, inline links exempt) and
// Apple / Material (44 px); about 4 chunks at a time (Cowan 2001); silent reading about 230 words a minute; plain sentences.
export const LIMITS = {
  contrastText: 4.5,
  contrastLarge: 3,
  minFont: 12,
  minTap: 44,
  minTapHard: 24,
  maxListItems: 9,
  maxSiblingCards: 9,
  maxWordsPerScreen: 120,
  maxReadMinutes: 2,
  wpm: 230,
  maxNesting: 4,
  maxColours: 8,
  maxHeadings: 12,
  maxAvgSentence: 20,
  maxSentence: 35,
  maxSpacingOffGrid: 0.35,
  maxLongParagraph: 90,
  maxDistinctSpacing: 14,
  maxHues: 5,
  phoneWidth: 500,
} as const

export interface Rgba {
  r: number
  g: number
  b: number
  a: number
}

export function parseColour(value: string): Rgba | null {
  const match = /^(rgba?|color)\(([^)]+)\)$/.exec(value.trim())
  if (match === null) return null
  const parts = (match[2] ?? "").replace("srgb", "").split(/[ ,/]+/).filter((part) => part !== "").map(Number)
  if (parts.length < 3 || parts.some((part) => Number.isNaN(part))) return null
  const scale = match[1] === "color" ? 255 : 1
  return { r: (parts[0] ?? 0) * scale, g: (parts[1] ?? 0) * scale, b: (parts[2] ?? 0) * scale, a: parts[3] ?? 1 }
}

export function blend(top: Rgba, bottom: Rgba): Rgba {
  const a = top.a + bottom.a * (1 - top.a)
  if (a === 0) return { r: 0, g: 0, b: 0, a: 0 }
  const mix = (t: number, b: number): number => (t * top.a + b * bottom.a * (1 - top.a)) / a
  return { r: mix(top.r, bottom.r), g: mix(top.g, bottom.g), b: mix(top.b, bottom.b), a }
}

function luminance(c: Rgba): number {
  const f = (v: number): number => {
    const x = v / 255
    return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4
  }
  return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b)
}

export function contrastRatio(a: Rgba, b: Rgba): number {
  const x = luminance(a)
  const y = luminance(b)
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05)
}

// Backgrounds from the nearest element up, over white. Null when an image or gradient sits behind the text (unknown).
export function backgroundOf(chain: readonly string[], hasImage: boolean): Rgba | null {
  if (hasImage) return null
  let base: Rgba = { r: 255, g: 255, b: 255, a: 1 }
  for (let i = chain.length - 1; i >= 0; i--) {
    const c = parseColour(chain[i] ?? "")
    if (c !== null && c.a > 0) base = blend(c, base)
  }
  return base
}

export function isLargeText(size: number, weight: number): boolean {
  return size >= 24 || (size >= 18.66 && weight >= 700)
}

export interface TextFact {
  at: string
  text: string
  fg: string
  bg: string[]
  bgImage: boolean
  size: number
  weight: number
}

export interface TapFact {
  at: string
  tag: string
  display: string
  w: number
  h: number
  label: string
  // The parent holds other text next to this element.
  parentText: boolean
  // A link to a place on the same page (href="#part"), such as a page's contents line.
  jump?: boolean
}

export interface Box {
  at: string
  l: number
  t: number
  r: number
  b: number
}

export interface ScopeFacts {
  // The width a person sees: the viewport, or a mockup frame's own width.
  width: number
  scrollWidth: number
  texts: TextFact[]
  edges: { at: string; right: number }[]
  clipped: { at: string; scroll: number; client: number }[]
  boxes: Box[]
  taps: TapFact[]
  images: { src: string; sized: boolean; alt: boolean }[]
  // Paddings and gaps, and every spacing value (margins too), in px.
  gaps: number[]
  spacing: number[]
}

export interface PageFacts {
  vw: number
  vh: number
  scrollWidth: number
  scrollHeight: number
  board: boolean
  scope: ScopeFacts
  frames: { at: string; width: number; scope: ScopeFacts }[]
  text: string
  listSizes: number[]
  siblingMax: number
  domDepth: number
  listNesting: number
  colours: string[]
  headings: number
  longestBlock: number
}

// WCAG 2.5.8 inline exception: a link inside a sentence is as small as the text around it.
export function isInlineInText(tap: Pick<TapFact, "tag" | "display" | "parentText">): boolean {
  return tap.tag === "a" && tap.display === "inline" && tap.parentText
}

export function wordCount(text: string): number {
  return (text.match(/\S+/g) ?? []).length
}

export function sentenceLengths(text: string): number[] {
  return text
    .split(/(?<=[.!?])\s+|\n{2,}/)
    .map((s) => wordCount(s))
    .filter((n) => n >= 3)
}

export function readMinutes(words: number): number {
  return Math.round((words / LIMITS.wpm) * 10) / 10
}

export interface Metrics {
  words: number
  readMinutes: number
  screens: number
  wordsPerScreen: number
  maxListItems: number
  maxSiblingCards: number
  domDepth: number
  listNesting: number
  distinctColours: number
  distinctHues: number
  headings: number
  avgSentenceWords: number
  maxSentenceWords: number
  longestBlockWords: number
}

function hueCount(colours: readonly string[]): number {
  const hues = new Set<number>()
  for (const value of colours) {
    const c = parseColour(value)
    if (c === null) continue
    const max = Math.max(c.r, c.g, c.b)
    const min = Math.min(c.r, c.g, c.b)
    if (max - min < 25) continue
    const d = max - min
    const h = max === c.r ? ((c.g - c.b) / d) % 6 : max === c.g ? (c.b - c.r) / d + 2 : (c.r - c.g) / d + 4
    hues.add(Math.round(((h * 60 + 360) % 360) / 30))
  }
  return hues.size
}

export function loadMetrics(page: PageFacts): Metrics {
  const words = wordCount(page.text)
  const lens = sentenceLengths(page.text)
  const screens = Math.max(1, page.scrollHeight / Math.max(1, page.vh))
  return {
    words,
    readMinutes: readMinutes(words),
    screens: Math.round(screens * 10) / 10,
    wordsPerScreen: Math.round(words / screens),
    maxListItems: Math.max(0, ...page.listSizes),
    maxSiblingCards: page.siblingMax,
    domDepth: page.domDepth,
    listNesting: page.listNesting,
    distinctColours: new Set(page.colours).size,
    distinctHues: hueCount(page.colours),
    headings: page.headings,
    avgSentenceWords: lens.length === 0 ? 0 : Math.round((lens.reduce((a, b) => a + b, 0) / lens.length) * 10) / 10,
    maxSentenceWords: Math.max(0, ...lens),
    longestBlockWords: page.longestBlock,
  }
}

const clip = (text: string, n: number): string => (text.length > n ? `${text.slice(0, n - 1)}…` : text)

function contrastIssues(texts: readonly TextFact[]): Issue[] {
  const out: Issue[] = []
  const seen = new Set<string>()
  let small = 0
  for (const t of texts) {
    if (t.size < LIMITS.minFont) {
      small++
      if (small <= 5) out.push({ sev: "warn", code: "small-font", msg: `${t.size}px text: "${clip(t.text, 30)}"`, at: t.at })
    }
    const fg = parseColour(t.fg)
    const bg = backgroundOf(t.bg, t.bgImage)
    if (fg === null || bg === null) continue
    const ratio = contrastRatio(fg.a < 1 ? blend(fg, bg) : fg, bg)
    const need = isLargeText(t.size, t.weight) ? LIMITS.contrastLarge : LIMITS.contrastText
    if (ratio >= need) continue
    const key = `${t.at}${t.fg}${ratio.toFixed(1)}`
    if (seen.has(key)) continue
    seen.add(key)
    out.push({ sev: ratio < need * 0.67 ? "error" : "warn", code: "contrast", msg: `${ratio.toFixed(2)}:1 (needs ${need}) "${clip(t.text, 30)}"`, at: t.at })
  }
  if (small > 5) out.push({ sev: "warn", code: "small-font", msg: `+${small - 5} more text elements under ${LIMITS.minFont}px` })
  return out
}

function overlapIssues(boxes: readonly Box[]): Issue[] {
  const out: Issue[] = []
  for (let i = 0; i < boxes.length && out.length < 4; i++) {
    for (let j = i + 1; j < boxes.length && out.length < 4; j++) {
      const a = boxes[i]
      const b = boxes[j]
      if (a === undefined || b === undefined) continue
      const w = Math.min(a.r, b.r) - Math.max(a.l, b.l)
      const h = Math.min(a.b, b.b) - Math.max(a.t, b.t)
      const smaller = Math.min((a.r - a.l) * (a.b - a.t), (b.r - b.l) * (b.b - b.t))
      if (w > 4 && h > 4 && w * h > 0.2 * smaller) out.push({ sev: "error", code: "overlap", msg: `${a.at} overlaps ${b.at}`, at: a.at })
    }
  }
  return out
}

function tapIssues(taps: readonly TapFact[], width: number): Issue[] {
  const out: Issue[] = []
  for (const tap of taps) {
    if (isInlineInText(tap)) continue
    const m = Math.min(tap.w, tap.h)
    const size = `${Math.round(tap.w)}x${Math.round(tap.h)}px "${clip(tap.label, 20)}" (min ${LIMITS.minTap})`
    // A small jump link only scrolls the page: a missed tap loses nothing and scrolling does the same, so it never holds.
    if (m < LIMITS.minTapHard) out.push({ sev: tap.jump === true ? "warn" : "error", code: "tap-target", msg: size, at: tap.at })
    else if (width <= LIMITS.phoneWidth && m < LIMITS.minTap) out.push({ sev: "warn", code: "tap-target", msg: size, at: tap.at })
  }
  return out
}

function spacingIssues(scope: ScopeFacts): Issue[] {
  const out: Issue[] = []
  const gaps = scope.gaps.filter((v) => v > 0)
  const off = gaps.filter((v) => Math.abs(v / 4 - Math.round(v / 4)) > 0.05)
  if (gaps.length > 0 && off.length / gaps.length > LIMITS.maxSpacingOffGrid) {
    out.push({ sev: "warn", code: "spacing", msg: `off 4px grid on ${Math.round((100 * off.length) / gaps.length)}% of paddings/gaps (e.g. ${[...new Set(off)].slice(0, 6).join(", ")}px)` })
  }
  const distinct = new Set(scope.spacing.filter((v) => v > 0).map(Math.round))
  if (distinct.size > LIMITS.maxDistinctSpacing) out.push({ sev: "warn", code: "spacing", msg: `${distinct.size} distinct spacing values (aim <= ${LIMITS.maxDistinctSpacing}: use a scale)` })
  return out
}

// One scope (the page, or one mockup frame). sideways: whether the scroll width counts (a board page skips it).
function scopeIssues(scope: ScopeFacts, opts: { sideways: boolean; taps: boolean; where?: string }): Issue[] {
  const out: Issue[] = [...contrastIssues(scope.texts)]
  if (opts.sideways) {
    if (scope.scrollWidth > scope.width + 1) out.push({ sev: "error", code: "h-overflow", msg: `content ${scope.scrollWidth}px wide in ${scope.width}px`, ...(opts.where === undefined ? {} : { at: opts.where }) })
    for (const e of scope.edges.slice(0, 4)) out.push({ sev: "error", code: "element-overflow", msg: `${e.at} ends at ${Math.round(e.right)}px (> ${scope.width})`, at: e.at })
  }
  for (const c of scope.clipped) out.push({ sev: "warn", code: "clipped", msg: `text cut off in ${c.at} (${c.scroll}>${c.client})`, at: c.at })
  out.push(...overlapIssues(scope.boxes))
  if (opts.taps) out.push(...tapIssues(scope.taps, scope.width))
  for (const im of scope.images) {
    if (!im.sized) out.push({ sev: "warn", code: "img-size", msg: `<img> without width/height: ${im.src.slice(0, 40)}` })
    if (!im.alt) out.push({ sev: "warn", code: "img-alt", msg: "<img> without alt" })
  }
  out.push(...spacingIssues(scope))
  return out
}

function loadIssues(m: Metrics): Issue[] {
  const out: Issue[] = []
  if (m.maxListItems > LIMITS.maxListItems) out.push({ sev: "warn", code: "load-list", msg: `list with ${m.maxListItems} items (limit ${LIMITS.maxListItems}; chunk or group)` })
  if (m.maxSiblingCards > LIMITS.maxSiblingCards) out.push({ sev: "warn", code: "load-cards", msg: `${m.maxSiblingCards} identical sibling blocks in one group (limit ${LIMITS.maxSiblingCards})` })
  if (m.words > LIMITS.maxWordsPerScreen && m.wordsPerScreen > LIMITS.maxWordsPerScreen) out.push({ sev: "warn", code: "load-density", msg: `${m.wordsPerScreen} words per screen (limit ${LIMITS.maxWordsPerScreen})` })
  if (m.readMinutes > LIMITS.maxReadMinutes) out.push({ sev: "warn", code: "load-reading", msg: `${m.readMinutes} min to read (limit ${LIMITS.maxReadMinutes})` })
  if (m.longestBlockWords > LIMITS.maxLongParagraph) out.push({ sev: "warn", code: "load-wall", msg: `one block of ${m.longestBlockWords} words (limit ${LIMITS.maxLongParagraph}); split or bullet it` })
  if (m.avgSentenceWords > LIMITS.maxAvgSentence || m.maxSentenceWords > LIMITS.maxSentence) out.push({ sev: "warn", code: "load-sentences", msg: `avg ${Math.round(m.avgSentenceWords)} / max ${m.maxSentenceWords} words per sentence (limits ${LIMITS.maxAvgSentence} / ${LIMITS.maxSentence})` })
  if (m.domDepth > LIMITS.maxNesting * 5 || m.listNesting > LIMITS.maxNesting) out.push({ sev: "warn", code: "load-nesting", msg: `nesting: lists ${m.listNesting} deep, DOM ${m.domDepth}` })
  if (m.distinctColours > LIMITS.maxColours * 2 || m.distinctHues > LIMITS.maxHues) out.push({ sev: "warn", code: "load-colours", msg: `${m.distinctColours} distinct colours, ${m.distinctHues} hues (limit hues ${LIMITS.maxHues})` })
  if (m.headings > LIMITS.maxHeadings) out.push({ sev: "warn", code: "load-headings", msg: `${m.headings} headings (limit ${LIMITS.maxHeadings})` })
  return out
}

// Words that point by place. The layout stacks on a phone, so "on the right" or "the table above" can point at the
// wrong thing there; name the part instead. Plain "left"/"right" only count in a place phrase ("3 left" is fine).
const DIRECTION = /\b(?:(?:on|to|at) the (?:left|right)(?:-hand side| side)?|(?:left|right)(?:-hand)? (?:side|column|panel|pane|card|frame|half)|above|below)\b/gi

export function directionWords(text: string): string[] {
  return [...new Set((text.match(DIRECTION) ?? []).map((w) => w.toLowerCase()))]
}

function directionIssues(text: string): Issue[] {
  const words = directionWords(text)
  if (words.length === 0) return []
  const shown = words.slice(0, 3).map((w) => `"${w}"`).join(", ")
  return [{ sev: "warn", code: "direction-words", msg: `${shown}${words.length > 3 ? ` +${words.length - 3}` : ""} in the text: the layout stacks on a phone; name the part instead` }]
}

function merge(issues: readonly Issue[]): Issue[] {
  const seen = new Map<string, Issue>()
  for (const i of issues) {
    const k = `${i.sev}${i.code}${i.msg}`
    const old = seen.get(k)
    if (old === undefined) seen.set(k, { ...i, count: 1 })
    else old.count = (old.count ?? 1) + 1
  }
  return [...seen.values()]
}

// Board mode (a mockup board, meta got6-board=mockup): the page itself may scroll sideways and hold small targets;
// each marked frame is checked at its own width instead.
export function evaluatePage(page: PageFacts): { issues: Issue[]; metrics: Metrics } {
  const metrics = loadMetrics(page)
  const issues = scopeIssues(page.scope, { sideways: !page.board, taps: !page.board })
  if (page.board) for (const frame of page.frames) issues.push(...scopeIssues(frame.scope, { sideways: true, taps: true, where: frame.at }).map((i) => ({ ...i, msg: `[${frame.width}px frame] ${i.msg}` })))
  // Load limits are for reading on a desktop-size view, as the phone view only reflows the same words.
  if (page.vw > LIMITS.phoneWidth) issues.push(...loadIssues(metrics))
  issues.push(...directionIssues(page.text))
  return { issues: merge(issues), metrics }
}

export type CheckOutcome =
  | { state: "checked"; errors: Issue[]; warnings: Issue[]; metrics: Metrics }
  | { state: "not_checked"; reason: string }

// The desktop and the phone view together. A board has the desktop view only.
export function outcomeOf(views: readonly { name: string; page: PageFacts }[]): CheckOutcome {
  const all: Issue[] = []
  let metrics: Metrics | null = null
  for (const view of views) {
    const result = evaluatePage(view.page)
    if (metrics === null) metrics = result.metrics
    all.push(...result.issues.map((i) => (views.length > 1 && i.sev === "error" ? { ...i, msg: `${view.name}: ${i.msg}` } : i)))
  }
  if (metrics === null) return { state: "not_checked", reason: "no view" }
  const issues = merge(all)
  return { state: "checked", errors: issues.filter((i) => i.sev === "error"), warnings: issues.filter((i) => i.sev === "warn"), metrics }
}
