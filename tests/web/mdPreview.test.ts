import { describe, expect, test } from "vitest"
import { findMdLinks } from "../../web/src/localPaths.js"
import { mdChipPaths, mdContentFrom, mdContentMessage, mdStateFrom } from "../../web/src/mdPreview.js"
import { parseRichText, type Block } from "../../web/src/richText.js"

const paths = (text: string) => findMdLinks(text).map((link) => link.path)

describe("findMdLinks", () => {
  test("finds Windows and posix .md paths, case-insensitively, without trailing punctuation", () => {
    expect(paths("see C:\\Users\\demo\\Got6\\spaces\\alpha\\handoff.md.")).toEqual(["C:\\Users\\demo\\Got6\\spaces\\alpha\\handoff.md"])
    expect(paths("(/home/demo/notes/PLAN.MD), ok")).toEqual(["/home/demo/notes/PLAN.MD"])
  })

  test("finds Markdown link targets, also with spaces in <>", () => {
    expect(paths("[plan](C:\\a\\plan.md) and [x](<C:\\My Notes\\x.md>)")).toEqual(["C:\\a\\plan.md", "C:\\My Notes\\x.md"])
  })

  test("skips other files and URLs", () => {
    expect(paths("C:\\a\\notes.mdx C:\\a\\x.md5 C:\\a\\x.md.bak https://example.com/a.md /api/state.md C:\\a\\p.html")).toEqual([])
  })

  test("one chip per file, at most four", () => {
    const links = ["a", "b", "a", "c", "d", "e"].map((name) => ({ path: `C:\\x\\${name}.md` }))
    expect(mdChipPaths(links)).toEqual(["C:\\x\\a.md", "C:\\x\\b.md", "C:\\x\\c.md", "C:\\x\\d.md"])
  })
})

describe("server answers", () => {
  test("state", () => {
    expect(mdStateFrom({ bytes: 5 })).toEqual({ kind: "ready", bytes: 5 })
    expect(mdStateFrom({ error: "not_found" })).toEqual({ kind: "not_found" })
    expect(mdStateFrom({ error: "too_large", bytes: 9 })).toEqual({ kind: "too_large", bytes: 9 })
    expect(mdStateFrom({ error: "not_allowed" })).toEqual({ kind: "hidden" })
    expect(mdStateFrom(null)).toEqual({ kind: "hidden" })
  })

  test("content and messages", () => {
    expect(mdContentFrom({ bytes: 1, text: "# a" })).toEqual({ kind: "text", text: "# a" })
    expect(mdContentFrom({ error: "too_large", bytes: 2 })).toEqual({ kind: "too_large", bytes: 2 })
    expect(mdContentFrom({})).toEqual({ kind: "failed" })
    expect(mdContentMessage({ kind: "too_large", bytes: 2 })).toContain("1 MB")
  })
})

// The modal draws these blocks with FormattedText: React escapes every text node, and the only link
// kinds are url/link (safeHref) and path, so a file's HTML can only ever show up as text.
describe("Markdown from a file, as the chat renderer sees it", () => {
  const kinds = (items: Block[]) => items.map((block) => block.kind)

  test("headings, lists, code and tables parse into blocks", () => {
    const parsed = parseRichText("# Title\n\n- first\n- second\n\n```js\nconst a = 1\n```\n\n| a | b |\n|---|---|\n| 1 | 2 |\n")
    expect(kinds(parsed)).toEqual(expect.arrayContaining(["heading", "bullet", "code", "table"]))
    expect(parsed.find((block) => block.kind === "code")).toMatchObject({ text: "const a = 1" })
  })

  test("script and onerror HTML stays literal text; a javascript: link is not a link", () => {
    const parsed = parseRichText('# Hi\n\n<script>alert(1)</script>\n\n<img src=x onerror="alert(2)">\n\n[bad](javascript:alert(3))\n')
    const json = JSON.stringify(parsed)
    expect(json).toContain("<script>alert(1)</script>")
    expect(json).not.toContain('"kind":"link"')
    expect(json).not.toContain('"kind":"url"')
    const inlines = parsed.flatMap((block) => ("content" in block ? block.content : []))
    expect(inlines.every((inline) => inline.kind === "text")).toBe(true)
  })

  test("a web link keeps its real host", () => {
    const [block] = parseRichText("[docs](https://example.com/a)")
    expect(block).toMatchObject({ kind: "paragraph", content: [{ kind: "link", url: "https://example.com/a", host: "example.com" }] })
  })
})
