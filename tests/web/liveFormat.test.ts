import { describe, expect, test } from "vitest"
import { liveSpans, type LiveSpan, type LiveStyle } from "../../web/src/liveFormat.js"
import { inlineMarks } from "../../web/src/richText.js"

const SOUP = ["*", "**", "_", "~~", "`", "[", "](", "https://x.io/", ")", "a", "b c", "🎉", "\n", "/", "@ana"]

// A fixed pseudo-random text, so failures repeat.
function soup(seed: number, length: number): string {
  let state = seed
  const parts: string[] = []
  for (let index = 0; index < length; index++) {
    state = (state * 1103515245 + 12345) % 2147483648
    parts.push(SOUP[state % SOUP.length])
  }
  return parts.join("")
}

describe("inlineMarks offsets", () => {
  test("every mark sits on the source's own markers", () => {
    for (let seed = 1; seed <= 400; seed++) {
      const source = soup(seed, 30)
      expect(joined(liveSpans(source, ["ana"]))).toBe(source)
      for (const mark of inlineMarks(source)) {
        expect(mark.start).toBeGreaterThanOrEqual(0)
        expect(mark.end).toBeLessThanOrEqual(source.length)
        expect(mark.open + mark.close).toBeLessThanOrEqual(mark.end - mark.start)
        const open = source.slice(mark.start, mark.start + mark.open)
        if (mark.kind === "code") expect(open).toBe("`")
        if (mark.kind === "bold") expect(["**", "__"]).toContain(open)
        if (mark.kind === "italic") expect(["*", "_"]).toContain(open)
        if (mark.kind === "strike") expect(open).toBe("~~")
        if (mark.kind === "url") expect(source.slice(mark.start, mark.end)).toMatch(/^https:\/\//)
        if (mark.kind === "link") expect(open).toBe("[")
      }
    }
  })

  test("marks after code, links and urls land at the right place", () => {
    const source = "`a` [l](https://x.io) https://y.io/z 🎉 **b**"
    const bold = inlineMarks(source).find((mark) => mark.kind === "bold")
    expect(bold && source.slice(bold.start, bold.end)).toBe("**b**")
  })
})

// Each span as "text|style,style" for compact expectations.
function show(spans: LiveSpan[]): string[] {
  return spans.map((span) => (span.styles.length === 0 ? span.text : `${span.text}|${span.styles.join(",")}`))
}

function joined(spans: LiveSpan[]): string {
  return spans.map((span) => span.text).join("")
}

function stylesAt(text: string, index: number, names: readonly string[] = []): LiveStyle[] {
  let offset = 0
  for (const span of liveSpans(text, names)) {
    if (index < offset + span.text.length) return span.styles
    offset += span.text.length
  }
  throw new Error("index past the end")
}

describe("liveSpans keeps every character", () => {
  const samples = [
    "",
    "plain words",
    "**bold** and _it_ and ~~gone~~ and `code`",
    "**unclosed and _also",
    "line one\n\n- item\n1. first\n> quote\n# Title",
    "```ts\nconst a = 1 **no**\n```\nafter",
    "emoji 🎉 **bold 🎉** `🎉`",
    "@ana fix [the docs](https://example.com/a_b_c) at https://x.org/__init__",
    "\n\n trailing\n",
    "``` unclosed fence\n**x**",
    "a\r\nb **c**\r\n",
  ]
  for (const sample of samples) {
    test(JSON.stringify(sample), () => {
      const spans = liveSpans(sample, ["ana"])
      expect(joined(spans)).toBe(sample)
      expect(spans.every((span) => span.text !== "")).toBe(true)
    })
  }
})

describe("liveSpans styles", () => {
  test("plain text is one unstyled span", () => {
    expect(show(liveSpans("just text"))).toEqual(["just text"])
  })

  test("bold, italic, strike and code keep their markers as muted marks", () => {
    expect(show(liveSpans("**b** _i_ ~~s~~ `c`"))).toEqual([
      "**|bold,marker",
      "b|bold",
      "**|bold,marker",
      " ",
      "_|italic,marker",
      "i|italic",
      "_|italic,marker",
      " ",
      "~~|strike,marker",
      "s|strike",
      "~~|strike,marker",
      " ",
      "`|code,marker",
      "c|code",
      "`|code,marker",
    ])
  })

  test("star italic works like underscore italic", () => {
    expect(show(liveSpans("*i*"))).toEqual(["*|italic,marker", "i|italic", "*|italic,marker"])
  })

  test("nesting adds up", () => {
    expect(show(liveSpans("**a _b_ c**"))).toEqual([
      "**|bold,marker",
      "a |bold",
      "_|bold,italic,marker",
      "b|bold,italic",
      "_|bold,italic,marker",
      " c|bold",
      "**|bold,marker",
    ])
  })

  test("unclosed markers stay plain, as the renderer shows them", () => {
    expect(show(liveSpans("**open and _half"))).toEqual(["**open and _half"])
    expect(show(liveSpans("`tick"))).toEqual(["`tick"])
  })

  test("code wins over emphasis inside it", () => {
    expect(show(liveSpans("`**x**`"))).toEqual(["`|code,marker", "**x**|code", "`|code,marker"])
  })

  test("globs and snake_case stay plain", () => {
    expect(show(liveSpans("src/**/*.ts and snake_case_name"))).toEqual(["src/**/*.ts and snake_case_name"])
  })

  test("emphasis can span lines of one paragraph but not a blank line", () => {
    expect(stylesAt("**a\nb**", 4)).toEqual(["bold"])
    expect(stylesAt("**a\n\nb**", 5)).toEqual([])
  })

  test("list lines mark their prefix", () => {
    expect(show(liveSpans("- one\n12. two **b**"))).toEqual([
      "- |bullet,marker",
      "one|bullet",
      "\n",
      "12. |numbered,marker",
      "two |numbered",
      "**|bold,numbered,marker",
      "b|bold,numbered",
      "**|bold,numbered,marker",
    ])
  })

  test("an unspaced list line is a paragraph and an indented one a nested item, as in the renderer", () => {
    expect(show(liveSpans("-no\n  - nested"))).toEqual(["-no\n", "  - |bullet,marker", "nested|bullet"])
  })

  test("quotes and headings", () => {
    expect(show(liveSpans("> said\n## Head"))).toEqual(["> |quote,marker", "said|quote", "\n", "## |heading,marker", "Head|heading"])
  })

  test("a fence makes code lines with no inline formatting", () => {
    expect(show(liveSpans("```\n**x**\n```\n**y**"))).toEqual([
      "```|marker,fence",
      "\n",
      "**x**|fence",
      "\n",
      "```|marker,fence",
      "\n",
      "**|bold,marker",
      "y|bold",
      "**|bold,marker",
    ])
  })

  test("an unclosed fence runs to the end", () => {
    expect(stylesAt("```\na\n**b**", 7)).toEqual(["fence"])
  })

  test("urls are marked and their underscores stay plain", () => {
    expect(show(liveSpans("see https://x.org/a_b_c now"))).toEqual(["see ", "https://x.org/a_b_c|url", " now"])
  })

  test("a markdown link mutes its brackets and address", () => {
    expect(show(liveSpans("[the **docs**](https://example.com)"))).toEqual([
      "[|link,marker",
      "the |link",
      "**|bold,link,marker",
      "docs|bold,link",
      "**|bold,link,marker",
      "](https://example.com)|link,marker",
    ])
  })

  test("a leading mention of a known agent is marked, the longest name wins", () => {
    expect(show(liveSpans("  @ana-b hi", ["ana", "ana-b"]))).toEqual(["  ", "@ana-b|mention", " hi"])
    expect(show(liveSpans("@ANA, hi", ["ana"]))).toEqual(["@ANA|mention", ", hi"])
  })

  test("a paste placeholder shows as a chip", () => {
    expect(show(liveSpans("a [Pasted] b", [], [{ start: 2, end: 10 }]))).toEqual(["a ", "[Pasted]|paste", " b"])
  })

  test("unknown or later mentions stay plain", () => {
    expect(show(liveSpans("@bob hi", ["ana"]))).toEqual(["@bob hi"])
    expect(show(liveSpans("hi @ana", ["ana"]))).toEqual(["hi @ana"])
  })
})
