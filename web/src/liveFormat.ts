import { startsWithMention } from "./derive.js"
import { closesFence, inlineMarks, isFenceLine, linePrefix, type InlineMarkKind, type LineKind } from "./richText.js"

export type LiveStyle = InlineMarkKind | LineKind | "marker" | "fence" | "mention" | "paste"

// One run of the message box text; joined in order, the spans give back the text exactly.
export interface LiveSpan {
  text: string
  styles: LiveStyle[]
}

const STYLES: readonly LiveStyle[] = ["bold", "italic", "strike", "code", "url", "link", "heading", "bullet", "numbered", "quote", "marker", "fence", "mention", "paste"]
const BIT = new Map(STYLES.map((style, index) => [style, 1 << index]))

class Paint {
  readonly bits: Uint16Array

  constructor(length: number) {
    this.bits = new Uint16Array(length)
  }

  add(style: LiveStyle, start: number, end: number): void {
    const bit = BIT.get(style) ?? 0
    for (let index = start; index < end; index++) this.bits[index] |= bit
  }

  inline(source: string, base: number): void {
    for (const mark of inlineMarks(source)) {
      const start = base + mark.start
      const end = base + mark.end
      this.add(mark.kind, start, end)
      this.add("marker", start, start + mark.open)
      this.add("marker", end - mark.close, end)
    }
  }
}

function lineRanges(text: string): Array<[number, number]> {
  const ranges: Array<[number, number]> = []
  let start = 0
  for (let end = text.indexOf("\n"); end !== -1; end = text.indexOf("\n", start)) {
    ranges.push([start, end])
    start = end + 1
  }
  ranges.push([start, text.length])
  return ranges
}

function paintMention(paint: Paint, text: string, names: readonly string[]): void {
  const lead = text.length - text.trimStart().length
  const rest = text.slice(lead)
  const name = names.filter((candidate) => candidate !== "" && startsWithMention(rest, candidate)).sort((a, b) => b.length - a.length)[0]
  if (name !== undefined) paint.add("mention", lead, lead + 1 + name.length)
}

// Reads the text the way the message renderer does, line blocks, fences and paragraphs alike.
// pastes: the long-paste placeholders, shown as chips.
export function liveSpans(text: string, names: readonly string[] = [], pastes: readonly { start: number; end: number }[] = []): LiveSpan[] {
  const paint = new Paint(text.length)
  const lines = lineRanges(text)
  let paragraph: number | null = null
  let paragraphEnd = 0
  const flush = (): void => {
    if (paragraph !== null) paint.inline(text.slice(paragraph, paragraphEnd), paragraph)
    paragraph = null
  }
  for (let index = 0; index < lines.length; index++) {
    const [start, end] = lines[index]
    const line = text.slice(start, end)
    if (isFenceLine(line)) {
      flush()
      paint.add("fence", start, end)
      paint.add("marker", start, start + 3)
      for (index++; index < lines.length; index++) {
        const [from, to] = lines[index]
        const closing = closesFence(text.slice(from, to))
        paint.add("fence", from, to)
        if (closing) {
          paint.add("marker", from, to)
          break
        }
      }
      continue
    }
    if (line.trim() === "") {
      flush()
      continue
    }
    const prefix = linePrefix(line)
    if (prefix !== null) {
      flush()
      paint.add(prefix.kind, start, end)
      paint.add("marker", start, start + prefix.length)
      paint.inline(line.slice(prefix.length), start + prefix.length)
      continue
    }
    paragraph ??= start
    paragraphEnd = end
  }
  flush()
  paintMention(paint, text, names)
  for (const paste of pastes) paint.add("paste", paste.start, paste.end)
  return spansOf(text, paint.bits)
}

function spansOf(text: string, bits: Uint16Array): LiveSpan[] {
  const spans: LiveSpan[] = []
  let start = 0
  for (let index = 1; index <= text.length; index++) {
    if (index < text.length && bits[index] === bits[start]) continue
    spans.push({ text: text.slice(start, index), styles: STYLES.filter((style) => (bits[start] & (BIT.get(style) ?? 0)) !== 0) })
    start = index
  }
  return spans
}
