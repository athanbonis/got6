import { expect, test } from "vitest"
import { parseRichText, previewPlainText, toPlainText, type Block, type Inline } from "../../web/src/richText.js"

function text(value: string): Inline {
  return { kind: "text", text: value }
}

function para(...content: Inline[]): Block {
  return { kind: "paragraph", content }
}

// Every markdown link must carry the host its URL really goes to.
function expectTrueHosts(nodes: Array<Block | Inline>): number {
  let links = 0
  for (const node of nodes) {
    if (node.kind === "link") {
      expect(node.host).toBe(new URL(node.url).hostname)
      expect(node.host).not.toBe("")
      links++
    }
    if ("children" in node && node.children) links += expectTrueHosts(node.children)
    if ("content" in node) links += expectTrueHosts(node.content)
  }
  return links
}

function link(url: string, host: string, children: Inline[]): Inline {
  return { kind: "link", url, host, children }
}

function inline(source: string): Inline[] {
  const blocks = parseRichText(source)
  expectTrueHosts(blocks)
  expect(blocks).toHaveLength(1)
  const [block] = blocks
  if (block.kind === "code" || block.kind === "blank" || block.kind === "table") throw new Error(`not a text block: ${block.kind}`)
  return block.content
}

test("plain text is one paragraph, kept as typed", () => {
  expect(parseRichText("hello there")).toEqual([para(text("hello there"))])
  expect(parseRichText("one\ntwo")).toEqual([para(text("one\ntwo"))])
})

test("inline code, bold, italic and strike", () => {
  expect(inline("run `pnpm test` now")).toEqual([text("run "), { kind: "code", text: "pnpm test" }, text(" now")])
  expect(inline("a **big** deal")).toEqual([text("a "), { kind: "bold", children: [text("big")] }, text(" deal")])
  expect(inline("a *small* and _quiet_ one")).toEqual([
    text("a "),
    { kind: "italic", children: [text("small")] },
    text(" and "),
    { kind: "italic", children: [text("quiet")] },
    text(" one"),
  ])
  expect(inline("~~gone~~ now")).toEqual([{ kind: "strike", children: [text("gone")] }, text(" now")])
})

test("bold nests inside italic", () => {
  expect(inline("*very **bold** inside*")).toEqual([
    { kind: "italic", children: [text("very "), { kind: "bold", children: [text("bold")] }, text(" inside")] },
  ])
  expect(inline("_a **b**_")).toEqual([{ kind: "italic", children: [text("a "), { kind: "bold", children: [text("b")] }] }])
})

test("underscores inside words are never italic", () => {
  expect(inline("set here_some_variable now")).toEqual([text("set here_some_variable now")])
  expect(inline("snake_case_name")).toEqual([text("snake_case_name")])
  expect(inline("_snake_case_")).toEqual([{ kind: "italic", children: [text("snake_case")] }])
  expect(inline("a_b and c_d")).toEqual([text("a_b and c_d")])
})

test("unclosed markers stay literal", () => {
  expect(inline("2 * 3 = 6")).toEqual([text("2 * 3 = 6")])
  expect(inline("**not closed")).toEqual([text("**not closed")])
  expect(inline("a `tick")).toEqual([text("a `tick")])
  expect(inline("~~half")).toEqual([text("~~half")])
  expect(inline("_open")).toEqual([text("_open")])
  expect(inline("** spaced **")).toEqual([text("** spaced **")])
})

test("formatting never crosses a blank line", () => {
  expect(parseRichText("**one\n\ntwo**")).toEqual([para(text("**one")), { kind: "blank" }, para(text("two**"))])
  expect(inline("**one\ntwo**")).toEqual([{ kind: "bold", children: [text("one\ntwo")] }])
})

test("nothing inside inline code is formatted or linkified", () => {
  expect(inline("`a **b** https://x.example _c_`")).toEqual([{ kind: "code", text: "a **b** https://x.example _c_" }])
  expect(inline("**`x**`**")).toEqual([{ kind: "bold", children: [{ kind: "code", text: "x**" }] }])
})

test("bare URLs become links and keep linkify's trailing rules", () => {
  expect(inline("see https://github.com/acme/widgets/pull/12.")).toEqual([
    text("see "),
    { kind: "url", url: "https://github.com/acme/widgets/pull/12" },
    text("."),
  ])
})

test("a URL inside bold is a link inside the bold", () => {
  expect(inline("**https://x.example/a_b**")).toEqual([{ kind: "bold", children: [{ kind: "url", url: "https://x.example/a_b" }] }])
})

test("[text](url) links only for http and https", () => {
  expect(inline("open [the PR](https://x.example/pull/1) now")).toEqual([
    text("open "),
    link("https://x.example/pull/1", "x.example", [text("the PR")]),
    text(" now"),
  ])
  expect(inline("[**bold** link](http://x.example)")).toEqual([
    link("http://x.example", "x.example", [{ kind: "bold", children: [text("bold")] }, text(" link")]),
  ])
  expect(inline("[click](javascript:alert(1))")).toEqual([text("[click](javascript:alert(1))")])
  expect(inline("[x](ftp://x.example)")).toEqual([text("[x](ftp://x.example)")])
  expect(inline("[a [b](https://x.example)")).toEqual([text("[a "), link("https://x.example", "x.example", [text("b")])])
})

test("fenced code blocks keep their text and language, with no formatting", () => {
  expect(parseRichText("before\n```ts\nconst a = **b**\n  https://x.example\n```\nafter")).toEqual([
    para(text("before")),
    { kind: "code", language: "ts", text: "const a = **b**\n  https://x.example" },
    para(text("after")),
  ])
  expect(parseRichText("```\nplain\n```")).toEqual([{ kind: "code", language: null, text: "plain" }])
})

test("an unclosed fence makes the rest of the message code", () => {
  expect(parseRichText("look:\n```\nline 1\n\n**line 2**")).toEqual([
    para(text("look:")),
    { kind: "code", language: null, text: "line 1\n\n**line 2**" },
  ])
})

test("list, quote and heading lines", () => {
  expect(parseRichText("- one\n* two\n1. three\n> said\n# Title\nplain")).toEqual([
    { kind: "bullet", content: [text("one")] },
    { kind: "bullet", content: [text("two")] },
    { kind: "numbered", number: "1", content: [text("three")] },
    { kind: "quote", content: [text("said")] },
    { kind: "heading", content: [text("Title")], level: 1 },
    para(text("plain")),
  ])
  expect(parseRichText("- **done**")).toEqual([{ kind: "bullet", content: [{ kind: "bold", children: [text("done")] }] }])
})

test("CRLF input reads like LF", () => {
  expect(parseRichText("a\r\n\r\n- b\r\n```\r\nc\r\n```")).toEqual([
    para(text("a")),
    { kind: "blank" },
    { kind: "bullet", content: [text("b")] },
    { kind: "code", language: null, text: "c" },
  ])
})

test("HTML is just text", () => {
  expect(inline("<script>alert(1)</script>")).toEqual([text("<script>alert(1)</script>")])
})

test("the preview cut keeps a URL cut by the ellipsis as text", () => {
  expect(parseRichText("see https://x.example/pul…", { preview: true })).toEqual([para(text("see https://x.example/pul…"))])
  expect(parseRichText("see https://x.example/pull and…", { preview: true })).toEqual([
    para(text("see "), { kind: "url", url: "https://x.example/pull" }, text(" and…")),
  ])
})

test("toPlainText strips the markers", () => {
  expect(toPlainText("**Done**: merged `main` into _feat_, see [PR](https://x.example/1) ~~old~~")).toBe(
    "Done: merged main into feat, see PR (x.example) old",
  )
  expect(toPlainText("# Title\n- one\n> quoted\n```js\ncode()\n```")).toBe("Title\n• one\nquoted\ncode()")
  expect(toPlainText("2 * 3 and snake_case_name")).toBe("2 * 3 and snake_case_name")
})

test("the parser stays linear on hostile input", () => {
  const chars = ["*", "`", "["]
  const hostile = Array.from({ length: 100_000 }, (_, i) => chars[i % 3]).join("")
  const size = 200_000
  const fill = (unit: string, tail = ""): string => unit.repeat(Math.ceil(size / unit.length)) + tail
  const inputs = [
    hostile,
    "*".repeat(100_000),
    "[".repeat(100_000),
    "`".repeat(100_000),
    "_a".repeat(50_000),
    "[a](".repeat(25_000),
    fill("[a](https://x", " )"),
    fill("[a](https://x", ")"),
    fill("](https://x", ")"),
    fill("[a](", "https://x)"),
    fill("[a]("),
    fill("](("),
    fill("[[a](https://x.example/", ")"),
  ]
  // Judged against plain text of the same size in the same run, so a busy machine slows both alike;
  // quadratic work on 100k+ characters would be thousands of times slower, far past this bound.
  const timed = (input: string): number => {
    const started = performance.now()
    parseRichText(input)
    toPlainText(input)
    return performance.now() - started
  }
  const plain = Math.max(...[1, 2, 3].map(() => timed("plain words ".repeat(Math.ceil(size / 12)))))
  for (const input of inputs) {
    expect(timed(input)).toBeLessThan(plain * 50 + 200)
  }
})

test("a link URL ends at whitespace or a parenthesis and is capped", () => {
  expect(inline("[a](https://x.example/b c)")).toEqual([text("[a]("), { kind: "url", url: "https://x.example/b" }, text(" c)")])
  const long = `https://x.example/${"a".repeat(2100)}`
  expect(inline(`[a](${long})`)).toEqual([text("[a]("), { kind: "url", url: long }, text(")")])
})

test("a label that looks like a URL leaves the whole construct as text", () => {
  expect(inline("[https://a.example](https://b.example)")).toEqual([text("[https://a.example](https://b.example)")])
  expect(inline("see [www.a.example](https://b.example) now")).toEqual([text("see [www.a.example](https://b.example) now")])
})

test("globs and wildcard paths stay exactly as typed", () => {
  for (const path of ["src/**/*.test.ts", "tests/*/foo*.ts", "C:\\repos\\*\\bin\\*.exe", "2*3*4", "**/*.ts", "a~~b~~c", "x__y__z"]) {
    expect(inline(path)).toEqual([text(path)])
  }
  expect(inline("run tests/*/foo*.ts and src/**/*.ts")).toEqual([text("run tests/*/foo*.ts and src/**/*.ts")])
})

test("emphasis still works next to punctuation", () => {
  expect(inline("**bold**, *italic*.")).toEqual([
    { kind: "bold", children: [text("bold")] },
    text(", "),
    { kind: "italic", children: [text("italic")] },
    text("."),
  ])
  expect(inline("(*note*)")).toEqual([text("("), { kind: "italic", children: [text("note")] }, text(")")])
  expect(inline("\"**quoted**\"")).toEqual([text('"'), { kind: "bold", children: [text("quoted")] }, text('"')])
})

test("previews read at most the first 2 000 characters", () => {
  expect(previewPlainText(`**a** ${"b".repeat(3000)}`)).toBe(`a ${"b".repeat(1994)}`)
  expect(previewPlainText("**short**")).toBe("short")
})

test("a label that reads like an address never links somewhere else", () => {
  const to = "(https://b.example/login)"
  const labels = [
    "**https://a.example**",
    "*https://a.example*",
    "_https://a.example_",
    "~~https://a.example~~",
    "`x` https://a.example",
    "\u200bhttps://a.example",
    "\u2060https://a.example",
    "\u202ehttps://a.example",
    "\ufeffhttps://a.example",
    "https\u200b://a.example",
    "see https://a.example",
    "<https://a.example>",
    "(https://a.example)",
    "'https://a.example'",
    "github.com",
    "GitHub.com/acme/repo",
    "a.example/x",
    "mailto:x@y.example",
    "me@home",
    "WWW.a",
  ]
  for (const label of labels) {
    const source = `[${label}]${to}`
    const blocks = parseRichText(source)
    expect(JSON.stringify(blocks)).not.toContain('"kind":"link"')
    expect(toPlainText(source)).toContain("b.example/login")
  }
  // Invisible marks that are not format characters, and line breaks.
  const marked = [
    "github\u034F.com",
    "github.\u034Fcom",
    "github\uFE0F.com",
    "github\u180B.com",
    "github\u0301.com",
    "github\u2800.com",
    "github\n.com",
    "github.\ncom",
    "github .com",
    "https:／／a.example",
    "ｇｉｔｈｕｂ．ｃｏｍ",
  ]
  for (const label of marked) {
    const source = `[${label}]${to}`
    const blocks = parseRichText(source)
    expect(JSON.stringify(blocks)).not.toContain('"kind":"link"')
    expect(toPlainText(source)).toContain("b.example/login")
  }
  expect(inline(`[**https://a.example**]${to}`)).toEqual([text(`[**https://a.example**]${to}`)])
})

test("ordinary labels still link, version numbers are not domains", () => {
  expect(inline("[the PR](https://github.com/o/r/pull/1)")).toEqual([link("https://github.com/o/r/pull/1", "github.com", [text("the PR")])])
  expect(inline("[v1.2 notes](https://ok.example)")).toEqual([link("https://ok.example", "ok.example", [text("v1.2 notes")])])
  expect(inline("[step 3.4b](https://ok.example)")).toEqual([link("https://ok.example", "ok.example", [text("step 3.4b")])])
})

test("the address check on labels stays linear", () => {
  for (const label of ["a.".repeat(100_000), "a".repeat(200_000), ".a1".repeat(70_000), "-".repeat(200_000) + ".1"]) {
    const started = performance.now()
    parseRichText(`[${label}](https://ok.example)`)
    expect(performance.now() - started).toBeLessThan(500)
  }
})

test("the preview cut never splits a surrogate pair", () => {
  const cut = previewPlainText(`${"a".repeat(1999)}😀 tail`)
  expect(cut).toBe("a".repeat(1999))
  expect(previewPlainText(`${"a".repeat(1998)}😀 tail`)).toBe(`${"a".repeat(1998)}😀`)
})

test("a markdown link always names its real host, also in plain text", () => {
  expect(toPlainText("[the PR](https://github.com/o/r/pull/1)")).toBe("the PR (github.com)")
  expect(inline("[docs](https://пример.example/путь)")).toEqual([link("https://пример.example/путь", "xn--e1afmkfd.example", [text("docs")])])
  expect(toPlainText("see [docs](https://пример.example/x) now")).toBe("see docs (xn--e1afmkfd.example) now")
  expect(previewPlainText("[x](https://B.Example:8080/p)")).toBe("x (b.example)")
})

test("a label with a line break never forms a link", () => {
  expect(parseRichText("[the\nPR](https://ok.example)")).toEqual([para(text("[the\nPR]("), { kind: "url", url: "https://ok.example" }, text(")"))])
})

function localLink(path: string, posix: boolean, children?: Inline[]): Inline {
  return { kind: "path", path, posix, code: false, ...(children && { children }) }
}

test("a Markdown link to a local Windows path is one path link with its label", () => {
  const target = "C:\\Users\\demo\\Got6\\wt\\.superpowers\\design\\chat-polish.html"
  expect(inline(`ready at [chat-polish.html](${target}), with toggles`)).toEqual([
    text("ready at "),
    localLink(target, false, [text("chat-polish.html")]),
    text(", with toggles"),
  ])
  expect(inline("[x](<C:\\Path With Spaces\\a.html>)")).toEqual([localLink("C:\\Path With Spaces\\a.html", false, [text("x")])])
  expect(inline("[x](C:\\Path%20With%20Spaces\\a.html)")).toEqual([localLink("C:\\Path With Spaces\\a.html", false, [text("x")])])
  expect(inline("[x](C:/a/b\\c.d/e.txt)")).toEqual([localLink("C:\\a\\b\\c.d\\e.txt", false, [text("x")])])
  expect(inline("[**the** page](D:\\a\\b.html)")).toEqual([localLink("D:\\a\\b.html", false, [{ kind: "bold", children: [text("the")] }, text(" page")])])
  expect(toPlainText(`see [the page](${target}) now`)).toBe("see the page now")
})

test("POSIX paths and file:/// URLs in Markdown links are path links too", () => {
  expect(inline("[out](/home/demo/out/report.html)")).toEqual([localLink("/home/demo/out/report.html", true, [text("out")])])
  expect(inline("[out](</home/demo/my out/a.html>)")).toEqual([localLink("/home/demo/my out/a.html", true, [text("out")])])
  expect(inline("[p](file:///C:/Users/demo/my%20page.html)")).toEqual([localLink("C:\\Users\\demo\\my page.html", false, [text("p")])])
  expect(inline("[p](file:///home/demo/a.html#top)")).toEqual([localLink("/home/demo/a.html", true, [text("p")])])
})

test("Markdown links to anything else stay text, http links are unchanged", () => {
  for (const source of ["[x](/api/state)", "[x](relative/a.html)", "[x](file://server/share/a.html)", "[x](<javascript:alert(1)>)", "[x](C:)"]) {
    expect(inline(source)).toEqual([text(source)])
  }
  expect(inline("[x](<https://x.example/a>)")).toEqual([link("https://x.example/a", "x.example", [text("x")])])
  expect(JSON.stringify(parseRichText("[x](<C:\\a\nb.html>)"))).not.toContain('"children"')
})

test("a path or address label on a local link shows the real path", () => {
  expect(inline("[C:\\safe\\a.html](C:\\other\\b.html)")).toEqual([localLink("C:\\other\\b.html", false)])
  expect(inline("[https://x.example](C:\\other\\b.html)")).toEqual([localLink("C:\\other\\b.html", false)])
})

test("indented list items nest, with 2- or 4-space indents, and an ordered sub-list keeps its numbers", () => {
  const source = ["- a", "  - b", "  - c", "    - d", "- e", "1. one", "    1. sub", "    2. sub", "2. two"].join("\n")
  const items = parseRichText(source).map((block) => (block.kind === "bullet" || block.kind === "numbered" ? [block.kind, block.kind === "numbered" ? block.number : "", block.depth ?? 0] : [block.kind]))
  expect(items).toEqual([
    ["bullet", "", 0],
    ["bullet", "", 1],
    ["bullet", "", 1],
    ["bullet", "", 2],
    ["bullet", "", 0],
    ["numbered", "1", 0],
    ["numbered", "1", 1],
    ["numbered", "2", 1],
    ["numbered", "2", 0],
  ])
})

test("a paragraph between lists starts nesting again from the top", () => {
  const blocks = parseRichText(["  - deep start", "text", "  - again"].join("\n"))
  expect(blocks.map((block) => [block.kind, block.kind === "bullet" ? (block.depth ?? 0) : null])).toEqual([["bullet", 0], ["paragraph", null], ["bullet", 0]])
})

test("headings know their level", () => {
  expect(parseRichText("# One\n## Two\n### Three").map((block) => (block.kind === "heading" ? block.level : null))).toEqual([1, 2, 3])
})

test("code keeps double dashes as typed", () => {
  expect(parseRichText("Run `got6 --version` now.")).toEqual([{ kind: "paragraph", content: [text("Run "), { kind: "code", text: "got6 --version" }, text(" now.")] }])
})
