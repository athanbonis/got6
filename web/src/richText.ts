import { linkify, previewPieces, safeHref, type Piece } from "./linkify.js"
import { codeSpanPath, localLinkTarget } from "./localPaths.js"
import type { MentionTarget } from "./agentMentions.js"
import { fitRow, splitTableRow, tableAlignments, type TableAlign } from "./richTable.js"

export type Inline =
  | { kind: "text"; text: string }
  | { kind: "code"; text: string }
  | { kind: "url"; url: string }
  // An absolute local path, from plain text, a whole code span or a Markdown link (children is its label).
  | { kind: "path"; path: string; posix: boolean; code: boolean; children?: Inline[] }
  // host is the destination's real host, always shown after the label.
  | { kind: "link"; url: string; host: string; children: Inline[] }
  | { kind: "bold" | "italic" | "strike"; children: Inline[] }
  // An agent's name, added when drawing (agentMentions.ts); target null: ended, not a link.
  | { kind: "mention"; name: string; target: MentionTarget | null }

// depth: how far a list item is nested, 0 at the top (left out there). level: a heading's 1 to 6 (#, ##, …).
export type Block =
  | { kind: "paragraph" | "quote"; content: Inline[] }
  | { kind: "heading"; content: Inline[]; level?: number }
  | { kind: "bullet"; content: Inline[]; depth?: number }
  | { kind: "numbered"; number: string; content: Inline[]; depth?: number }
  | { kind: "code"; language: string | null; text: string }
  // Each cell is its own inline content; every row has one cell per column.
  | { kind: "table"; align: TableAlign[]; header: Inline[][]; rows: Inline[][][] }
  | { kind: "blank" }

export interface RichTextOptions {
  // The text was cut with "…", so a URL running into the cut stays text.
  preview?: boolean
}

type Atom = Exclude<Inline, { kind: "text" | "bold" | "italic" | "strike" | "mention" }>
// A text object is a run kept literal as a whole, e.g. a link whose label looks like a URL.
type Unit = string | Atom | { kind: "text"; text: string }
type Match = { kind: "bold" | "italic" | "strike"; bit: number; length: number; close: number }
type Segment = { kind: "text"; text: string } | Atom
// size is how many source chars a link takes.
type LinkPart =
  | { kind: "text"; text: string }
  | { kind: "literal"; text: string }
  | { kind: "label"; label: string; url: string; host: string; size: number }
  | { kind: "local"; label: string; path: string; posix: boolean; size: number }

const FENCE = "```"
const LANGUAGE = /^[\w+#.-]+$/
// A list item may be indented with spaces: that nests it.
const BULLET = /^ *[-*] (.*)$/
const NUMBERED = /^ *(\d+)\. (.*)$/
const QUOTE = /^>(?: (.*))?$/
const HEADING = /^#{1,6} (.*)$/
const HTTP_URL = /^https?:\/\/\S+$/i
// Markers, whitespace, combining and format marks, variation selectors and the braille blank.
const LABEL_NOISE = /[*_~`\s\p{M}\p{Cf}\u180B-\u180F\uFE00-\uFE0F\u200B-\u200F\u202A-\u202E\u2060-\u2064\u2800\uFEFF\u{E0100}-\u{E01EF}]/gu
const LINE_BREAK = /[\r\n]/
const LETTER = /\p{L}/u
const HOST_CHAR = /[\p{L}\p{N}-]/u
const LETTER_OR_DIGIT = /[\p{L}\p{N}]/u
const SPACE = /\s/
const WORD = /[\p{L}\p{N}_]/u
const OPENING_PUNCTUATION = "([{\"'"
// After a closer these mean a path or a longer word, not the end of the emphasis.
const NOT_AFTER_CLOSER = "/\\*~"
const MAX_LINK_URL = 2048
const PREVIEW_CHARS = 2000

const BOLD = 1
const STRIKE = 2
const ITALIC = 4

function pushText(out: Inline[], text: string): void {
  if (text === "") return
  const last = out.at(-1)
  if (last?.kind === "text") last.text += text
  else out.push({ kind: "text", text })
}

// Code spans win over everything else; an empty pair stays literal.
function splitCode(source: string): Segment[] {
  const out: Segment[] = []
  let last = 0
  let open = source.indexOf("`")
  while (open !== -1) {
    const close = source.indexOf("`", open + 1)
    if (close === -1) break
    if (close === open + 1) {
      open = close
      continue
    }
    out.push({ kind: "text", text: source.slice(last, open) }, { kind: "code", text: source.slice(open + 1, close) })
    last = close + 1
    open = source.indexOf("`", last)
  }
  out.push({ kind: "text", text: source.slice(last) })
  return out
}

// next[i] is the first index at or after i whose char passes test, or -1.
function nextWhere(text: string, test: (char: string) => boolean): Int32Array {
  const next = new Int32Array(text.length + 2).fill(-1)
  for (let index = text.length - 1; index >= 0; index--) next[index] = test(text[index]) ? index : next[index + 1]
  return next
}

// A host-like token: host chars, a dot, then 2+ letters not running on into more letters or digits ("v1.2" is not one).
function hasDomain(text: string): boolean {
  for (let dot = text.indexOf("."); dot !== -1; dot = text.indexOf(".", dot + 1)) {
    if (dot === 0 || !HOST_CHAR.test(text[dot - 1])) continue
    let end = dot + 1
    while (end < text.length && LETTER.test(text[end])) end++
    if (end - dot - 1 >= 2 && !(end < text.length && LETTER_OR_DIGIT.test(text[end]))) return true
  }
  return false
}

// A label that reads like an address could show one place and open another, so it never becomes a link.
export function looksLikeAddress(label: string): boolean {
  const bare = label.normalize("NFKC").replace(LABEL_NOISE, "")
  const lower = bare.toLowerCase()
  return lower.includes("://") || lower.includes("www.") || bare.includes("@") || hasDomain(bare)
}

function isHttpUrl(url: string): boolean {
  return HTTP_URL.test(url) && safeHref(url) !== null
}

function hostOf(url: string): string {
  try {
    return new URL(url).hostname
  } catch {
    return ""
  }
}

type Ends = { url: Int32Array; angle: Int32Array }

// The "(url)" or "(<url>)" right after the "]" at close, and the index of its ")".
function linkTarget(text: string, close: number, ends: Ends): { url: string; end: number } | null {
  if (text[close + 1] !== "(") return null
  const from = close + 2
  if (text[from] === "<") {
    const gt = ends.angle[from + 1]
    if (gt === -1 || text[gt] !== ">" || text[gt + 1] !== ")" || gt - (from + 1) > MAX_LINK_URL) return null
    return { url: text.slice(from + 1, gt), end: gt + 1 }
  }
  const end = ends.url[from]
  if (end === -1 || text[end] !== ")" || end - from > MAX_LINK_URL) return null
  return { url: text.slice(from, end), end }
}

// A label that is itself a path or an address is not shown; the real path is.
function localLabel(label: string): boolean {
  return localLinkTarget(label) === null && !label.includes("://")
}

// Each "]" is tried by one "[" at most, and a URL never holds "(", so every char is read a bounded number of times.
function splitLinks(text: string): LinkPart[] {
  const out: LinkPart[] = []
  const opens = nextWhere(text, (char) => char === "[")
  const closes = nextWhere(text, (char) => char === "]")
  const ends: Ends = {
    url: nextWhere(text, (char) => char === "(" || char === ")" || SPACE.test(char)),
    angle: nextWhere(text, (char) => char === "<" || char === ">" || LINE_BREAK.test(char)),
  }
  let last = 0
  let index = opens[0]
  while (index !== -1) {
    const close = closes[index + 1]
    if (close === -1) break
    const another = opens[index + 1]
    if (another !== -1 && another < close) {
      index = another
      continue
    }
    const target = linkTarget(text, close, ends)
    if (target !== null) {
      const { url, end } = target
      const label = text.slice(index + 1, close)
      const host = isHttpUrl(url) ? hostOf(url) : ""
      const local = host === "" ? localLinkTarget(url) : null
      if (label.trim() !== "" && !LINE_BREAK.test(label) && (host !== "" || local !== null)) {
        const size = end + 1 - index
        out.push({ kind: "text", text: text.slice(last, index) })
        if (local !== null) out.push({ kind: "local", label, path: local.path, posix: local.posix, size })
        else out.push(looksLikeAddress(label) ? { kind: "literal", text: text.slice(index, end + 1) } : { kind: "label", label, url, host, size })
        last = end + 1
        index = opens[last]
        continue
      }
    }
    index = opens[index + 1]
  }
  out.push({ kind: "text", text: text.slice(last) })
  return out
}

function urlUnits(pieces: Piece[]): Unit[] {
  return pieces.flatMap((piece): Unit[] => {
    if (piece.kind === "link") return [{ kind: "url", url: piece.url }]
    if (piece.kind === "path") return [{ kind: "path", path: piece.path, posix: piece.posix, code: false }]
    return Array.from(piece.text)
  })
}

// Delimiters open after a boundary and close before one, so globs like src/**/*.ts stay literal.
class Emphasis {
  private readonly bold: Int32Array
  private readonly strike: Int32Array
  private readonly star: Int32Array
  private readonly under: Int32Array
  private readonly pairs: ReadonlyArray<{ char: string; bit: number; kind: "bold" | "strike"; closers: Int32Array }>

  constructor(private readonly units: Unit[]) {
    const size = units.length + 2
    this.bold = new Int32Array(size).fill(-1)
    this.strike = new Int32Array(size).fill(-1)
    this.star = new Int32Array(size).fill(-1)
    this.under = new Int32Array(size).fill(-1)
    for (let index = units.length - 1; index >= 0; index--) {
      this.bold[index] = this.closesPair(index, "*") && this.endsAfter(index + 2) ? index : this.bold[index + 1]
      this.strike[index] = this.closesPair(index, "~") && this.endsAfter(index + 2) ? index : this.strike[index + 1]
      this.star[index] = this.closesSingle(index, "*") && this.endsAfter(index + 1) ? index : this.star[index + 1]
      this.under[index] = this.closesSingle(index, "_") && this.endsAfter(index + 1) ? index : this.under[index + 1]
    }
    this.pairs = [
      { char: "*", bit: BOLD, kind: "bold", closers: this.bold },
      { char: "~", bit: STRIKE, kind: "strike", closers: this.strike },
    ]
  }

  private at(index: number): Unit | null {
    return index >= 0 && index < this.units.length ? this.units[index] : null
  }

  // Not whitespace and inside the text; code, links and literal runs count as solid.
  private solidAt(index: number): boolean {
    const unit = this.at(index)
    return unit !== null && (typeof unit !== "string" || !SPACE.test(unit))
  }

  private startsAfter(index: number): boolean {
    const unit = this.at(index)
    return unit === null || (typeof unit === "string" && (SPACE.test(unit) || OPENING_PUNCTUATION.includes(unit)))
  }

  private endsAfter(index: number): boolean {
    const unit = this.at(index)
    if (unit === null) return true
    if (typeof unit !== "string") return false
    return SPACE.test(unit) || (!WORD.test(unit) && !NOT_AFTER_CLOSER.includes(unit))
  }

  private isPair(index: number, char: string): boolean {
    return this.at(index) === char && this.at(index + 1) === char
  }

  private closesPair(index: number, char: string): boolean {
    return this.isPair(index, char) && this.solidAt(index - 1)
  }

  private closesSingle(index: number, char: string): boolean {
    return this.at(index) === char && this.solidAt(index - 1) && this.at(index - 1) !== char && this.at(index + 1) !== char
  }

  // A nested range ends where its outer closer starts, which counts as a boundary.
  private closeIn(closers: Int32Array, from: number, end: number, length: number, fits: (index: number) => boolean): number {
    const close = closers[from]
    if (close !== -1 && close + length <= end) return close
    const last = end - length
    return end < this.units.length && last >= from && fits(last) ? last : -1
  }

  private match(index: number, start: number, end: number, active: number): Match | null {
    const unit = this.at(index)
    if (index !== start || start === 0) {
      if (!this.startsAfter(index - 1)) return null
    }
    for (const option of this.pairs) {
      if (!this.isPair(index, option.char) || (active & option.bit) !== 0 || !this.solidAt(index + 2)) continue
      const close = this.closeIn(option.closers, index + 3, end, 2, (at) => this.closesPair(at, option.char))
      if (close !== -1) return { kind: option.kind, bit: option.bit, length: 2, close }
    }
    if ((active & ITALIC) !== 0 || !this.solidAt(index + 1) || this.at(index + 1) === unit) return null
    if (unit !== "*" && unit !== "_") return null
    const closers = unit === "*" ? this.star : this.under
    const close = this.closeIn(closers, index + 2, end, 1, (at) => this.closesSingle(at, unit))
    return close !== -1 ? { kind: "italic", bit: ITALIC, length: 1, close } : null
  }

  // The same pairing as parse, as unit ranges, for the message box's live view.
  collect(start: number, end: number, active: number, out: EmphasisRange[]): void {
    let index = start
    while (index < end) {
      const found = typeof this.units[index] === "string" ? this.match(index, start, end, active) : null
      if (found === null) {
        index++
        continue
      }
      out.push({ kind: found.kind, open: index, close: found.close, length: found.length })
      this.collect(index + found.length, found.close, active | found.bit, out)
      index = found.close + found.length
    }
  }

  parse(start: number, end: number, active: number): Inline[] {
    const out: Inline[] = []
    let index = start
    while (index < end) {
      const unit = this.units[index]
      if (typeof unit !== "string") {
        if (unit.kind === "text") pushText(out, unit.text)
        else out.push(unit)
        index++
        continue
      }
      const found = this.match(index, start, end, active)
      if (found === null) {
        pushText(out, unit)
        index++
        continue
      }
      out.push({ kind: found.kind, children: this.parse(index + found.length, found.close, active | found.bit) })
      index = found.close + found.length
    }
    return out
  }
}

function emphasis(units: Unit[]): Inline[] {
  return new Emphasis(units).parse(0, units.length, 0)
}

// size is how many source chars the unit stands for; label is set for a markdown link.
type Placed = { unit: Unit; size: number; label?: string }

function unitSize(unit: Unit): number {
  if (typeof unit === "string") return unit.length
  if (unit.kind === "url") return unit.url.length
  if (unit.kind === "link") return 0
  if (unit.kind === "path") return unit.code ? unit.path.length + 2 : unit.path.length
  return unit.kind === "code" ? unit.text.length + 2 : unit.text.length
}

function inlineUnits(source: string, cutAtEnd: boolean): Placed[] {
  const placed: Placed[] = []
  const segments = splitCode(source)
  segments.forEach((segment, segmentIndex) => {
    if (segment.kind !== "text") {
      const found = segment.kind === "code" ? codeSpanPath(segment.text) : null
      // The span keeps its own text, so the size still counts any spaces around the path.
      const unit: Unit = found === null ? segment : { kind: "path", ...found, code: true }
      placed.push({ unit, size: unitSize(segment) })
      return
    }
    const parts = splitLinks(segment.text)
    parts.forEach((part, partIndex) => {
      // A label is parsed on its own, so its markers never pair with the text around it.
      if (part.kind === "label") {
        const unit: Unit = { kind: "link", url: part.url, host: part.host, children: emphasis(Array.from(part.label)) }
        placed.push({ unit, size: part.size, label: part.label })
        return
      }
      if (part.kind === "local") {
        const children = localLabel(part.label) ? emphasis(Array.from(part.label)) : undefined
        const unit: Unit = { kind: "path", path: part.path, posix: part.posix, code: false, ...(children && { children }) }
        placed.push({ unit, size: part.size, label: part.label })
        return
      }
      if (part.kind === "literal") {
        placed.push({ unit: { kind: "text", text: part.text }, size: part.text.length })
        return
      }
      const atEnd = cutAtEnd && segmentIndex === segments.length - 1 && partIndex === parts.length - 1
      for (const unit of urlUnits(atEnd ? previewPieces(part.text) : linkify(part.text))) placed.push({ unit, size: unitSize(unit) })
    })
  })
  return placed
}

function parseInline(source: string, cutAtEnd: boolean): Inline[] {
  return emphasis(inlineUnits(source, cutAtEnd).map((placed) => placed.unit))
}

export type InlineMarkKind = "bold" | "italic" | "strike" | "code" | "url" | "link"

// [start, end) in the source; open and close are the marker lengths at each end.
export interface InlineMark {
  kind: InlineMarkKind
  start: number
  end: number
  open: number
  close: number
}

type EmphasisRange = { kind: "bold" | "italic" | "strike"; open: number; close: number; length: number }

function offsets(sizes: readonly number[], base: number): number[] {
  const starts = [base]
  for (const size of sizes) starts.push(starts[starts.length - 1] + size)
  return starts
}

function emphasisMarks(units: Unit[], starts: readonly number[], out: InlineMark[]): void {
  const ranges: EmphasisRange[] = []
  new Emphasis(units).collect(0, units.length, 0, ranges)
  for (const range of ranges) {
    out.push({ kind: range.kind, start: starts[range.open], end: starts[range.close + range.length], open: range.length, close: range.length })
  }
}

// Where the renderer finds inline formatting in one paragraph or line body, with the markers kept in place.
export function inlineMarks(source: string): InlineMark[] {
  const placed = inlineUnits(source, false)
  const starts = offsets(placed.map((item) => item.size), 0)
  if (starts[starts.length - 1] !== source.length) return []
  const marks: InlineMark[] = []
  placed.forEach(({ unit, label }, index) => {
    const start = starts[index]
    const end = starts[index + 1]
    if (typeof unit === "string" || unit.kind === "text") return
    if (unit.kind === "code" || (unit.kind === "path" && unit.code)) marks.push({ kind: "code", start, end, open: 1, close: 1 })
    else if (unit.kind === "url") marks.push({ kind: "url", start, end, open: 0, close: 0 })
    else if (label !== undefined) {
      marks.push({ kind: "link", start, end, open: 1, close: end - start - 1 - label.length })
      const chars = Array.from(label)
      emphasisMarks(chars, offsets(chars.map((char) => char.length), start + 1), marks)
    }
  })
  emphasisMarks(placed.map((item) => item.unit), starts, marks)
  return marks
}

export type LineKind = "heading" | "bullet" | "numbered" | "quote"

// A line the renderer shows as its own block, and how many chars its marker takes.
export function linePrefix(line: string): { kind: LineKind; length: number } | null {
  const rules: ReadonlyArray<[LineKind, RegExp]> = [
    ["heading", HEADING],
    ["bullet", BULLET],
    ["numbered", NUMBERED],
    ["quote", QUOTE],
  ]
  for (const [kind, rule] of rules) {
    const match = rule.exec(line)
    if (match) return { kind, length: line.length - (match.at(-1) ?? "").length }
  }
  return null
}

type LineBlock = Exclude<Block, { kind: "code" | "blank" | "paragraph" | "table" }>

function lineBlock(line: string, cutAtEnd: boolean): LineBlock | null {
  const prefix = linePrefix(line)
  if (prefix === null) return null
  const content = parseInline(line.slice(prefix.length), cutAtEnd)
  if (prefix.kind === "numbered") return { kind: "numbered", number: line.slice(0, prefix.length - 2).trim(), content }
  if (prefix.kind === "heading") return { kind: "heading", content, level: line.indexOf(" ") }
  return { kind: prefix.kind, content }
}

const MAX_LIST_DEPTH = 4

// A list item's depth from its indent: deeper than the item above nests one more, back to an earlier indent goes back
// to that level. Works with 2- and 4-space indents alike. Updates indents in place.
export function listDepth(indents: number[], indent: number): number {
  while (indents.length > 0 && (indents.at(-1) ?? 0) > indent) indents.pop()
  if (indents.length === 0 || (indents.at(-1) ?? 0) < indent) indents.push(indent)
  return Math.min(indents.length - 1, MAX_LIST_DEPTH)
}

export function isFenceLine(line: string): boolean {
  return line.startsWith(FENCE)
}

export function closesFence(line: string): boolean {
  return line.trim() === FENCE
}

function openFence(line: string): { language: string | null; first: string | null } | null {
  if (!isFenceLine(line)) return null
  const rest = line.slice(FENCE.length).trim()
  if (rest === "") return { language: null, first: null }
  return LANGUAGE.test(rest) ? { language: rest, first: null } : { language: null, first: line.slice(FENCE.length) }
}

// A table starting at lines[start]: a header row, then a separator with as many cells.
function tableAt(lines: string[], start: number, preview: boolean): { block: Block; end: number } | null {
  const header = splitTableRow(lines[start])
  const align = start + 1 < lines.length ? tableAlignments(lines[start + 1]) : null
  if (header === null || align === null || align.length !== header.length) return null
  const rows: string[][] = []
  let end = start + 2
  while (end < lines.length && lines[end].trim() !== "" && !isFenceLine(lines[end])) {
    const cells = splitTableRow(lines[end])
    if (cells === null) break
    rows.push(fitRow(cells, header.length))
    end++
  }
  const lastCut = preview && end === lines.length
  const parseRow = (cells: string[], isLast: boolean): Inline[][] =>
    cells.map((cell, index) => parseInline(cell, isLast && lastCut && index === cells.length - 1))
  return {
    block: {
      kind: "table",
      align,
      header: parseRow(header, rows.length === 0),
      rows: rows.map((row, index) => parseRow(row, index === rows.length - 1)),
    },
    end,
  }
}

export function parseRichText(source: string, options: RichTextOptions = {}): Block[] {
  const lines = source.split(/\r?\n/)
  const blocks: Block[] = []
  let paragraph: string[] = []
  // Indents of the list items above, outermost first. Anything but a list item or a blank line ends the list.
  let listIndents: number[] = []
  const flush = (cutAtEnd: boolean): void => {
    if (paragraph.length > 0) {
      blocks.push({ kind: "paragraph", content: parseInline(paragraph.join("\n"), cutAtEnd) })
      listIndents = []
    }
    paragraph = []
  }
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index]
    const isLast = index === lines.length - 1
    const fence = openFence(line)
    if (fence) {
      flush(false)
      const code: string[] = fence.first === null ? [] : [fence.first]
      index++
      while (index < lines.length && !closesFence(lines[index])) code.push(lines[index++])
      blocks.push({ kind: "code", language: fence.language, text: code.join("\n") })
      continue
    }
    if (line.trim() === "") {
      flush(false)
      if (blocks.length > 0 && blocks.at(-1)?.kind !== "blank") blocks.push({ kind: "blank" })
      continue
    }
    const table = tableAt(lines, index, options.preview === true)
    if (table) {
      flush(false)
      blocks.push(table.block)
      index = table.end - 1
      continue
    }
    const block = lineBlock(line, options.preview === true && isLast)
    if (block) {
      flush(false)
      if (block.kind === "bullet" || block.kind === "numbered") {
        const depth = listDepth(listIndents, line.length - line.trimStart().length)
        blocks.push(depth === 0 ? block : { ...block, depth })
      } else {
        listIndents = []
        blocks.push(block)
      }
      continue
    }
    paragraph.push(line)
    if (isLast) flush(options.preview === true)
  }
  flush(false)
  while (blocks.at(-1)?.kind === "blank") blocks.pop()
  return blocks
}

function plainInline(content: Inline[]): string {
  return content
    .map((node) => {
      switch (node.kind) {
        case "text":
        case "code":
          return node.text
        case "url":
          return node.url
        case "mention":
          return `@${node.name}`
        case "path":
          return node.children ? plainInline(node.children) : node.path
        case "link":
          return `${plainInline(node.children)} (${node.host})`
        case "bold":
        case "italic":
        case "strike":
          return plainInline(node.children)
        default:
          node satisfies never
          return ""
      }
    })
    .join("")
}

function plainBlock(block: Block): string {
  switch (block.kind) {
    case "code":
      return block.text
    case "blank":
      return ""
    case "bullet":
      return `• ${plainInline(block.content)}`
    case "numbered":
      return `${block.number}. ${plainInline(block.content)}`
    case "paragraph":
    case "heading":
    case "quote":
      return plainInline(block.content)
    case "table":
      return [block.header, ...block.rows].map((row) => row.map(plainInline).join(" | ")).join("\n")
    default:
      block satisfies never
      return ""
  }
}

// What previews show: the words without the formatting markers.
export function toPlainText(source: string): string {
  return parseRichText(source).map(plainBlock).join("\n")
}

// Previews show one short line, so only the start of a long message is read.
export function previewPlainText(source: string): string {
  const cut = source.slice(0, PREVIEW_CHARS)
  const last = cut.charCodeAt(cut.length - 1)
  // Never end on half of a surrogate pair.
  return toPlainText(last >= 0xd800 && last <= 0xdbff ? cut.slice(0, -1) : cut)
}
