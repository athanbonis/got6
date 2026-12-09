import { describe, expect, test } from "vitest"
import { linkify, previewPieces, type Piece } from "../../web/src/linkify.js"
import { codeSpanPath, editorFoundFrom, localLinkTarget, openPathErrorFrom, openPathErrorText, pathMenuItems, posixPathsOpen } from "../../web/src/localPaths.js"
import { inlineMarks, parseRichText, toPlainText, type Inline } from "../../web/src/richText.js"

function paths(text: string): string[] {
  return linkify(text).flatMap((piece: Piece) => (piece.kind === "path" ? [piece.path] : []))
}

function inline(source: string): Inline[] {
  const [block] = parseRichText(source)
  return block !== undefined && block.kind === "paragraph" ? block.content : []
}

describe("localLinkTarget", () => {
  test("reads local Markdown link targets", () => {
    expect(localLinkTarget("C:\\a\\b.html")).toEqual({ path: "C:\\a\\b.html", posix: false, query: "", hash: "" })
    expect(localLinkTarget("<C:\\a b\\c.html?v=1#t>")).toEqual({ path: "C:\\a b\\c.html", posix: false, query: "?v=1", hash: "#t" })
    expect(localLinkTarget("C:/a/b%20c/C#/notes.md")).toEqual({ path: "C:\\a\\b c\\C#\\notes.md", posix: false, query: "", hash: "" })
    expect(localLinkTarget("/tmp/x y/a.txt")).toEqual({ path: "/tmp/x y/a.txt", posix: true, query: "", hash: "" })
    expect(localLinkTarget("file:///C:/a/b.txt?x")).toEqual({ path: "C:\\a\\b.txt", posix: false, query: "", hash: "" })
  })

  test("refuses anything that is not a plain local path", () => {
    for (const bad of ["https://x.example", "javascript:alert(1)", "/api/state", "a/b.html", "file://host/a.html", "\\\\server\\share\\a.html", "C:\\a%E0%A4%A","C:\\a%0Ab", "C:\\", "C:\\a|b"]) {
      expect(localLinkTarget(bad)).toBeNull()
    }
  })
})

describe("paths in plain text", () => {
  test("Windows drive paths to files and folders", () => {
    expect(paths("see C:\\repos\\x\\file.md and C:\\repos\\x\\folder")).toEqual(["C:\\repos\\x\\file.md", "C:\\repos\\x\\folder"])
    expect(paths("also D:/work/notes.txt")).toEqual(["D:/work/notes.txt"])
  })

  test("trailing punctuation is left out", () => {
    expect(paths("Saved to C:\\repos\\x\\file.md.")).toEqual(["C:\\repos\\x\\file.md"])
    expect(paths("(in C:\\repos\\x), then C:\\y\\z: done; C:\\a\\b!")).toEqual(["C:\\repos\\x", "C:\\y\\z", "C:\\a\\b"])
    expect(paths('"C:\\repos\\x"')).toEqual(["C:\\repos\\x"])
  })

  test("POSIX paths only under clear roots, with two segments", () => {
    expect(linkify("see /home/u/x and /Users/ann/code/app.ts")).toEqual([
      { kind: "text", text: "see " },
      { kind: "path", path: "/home/u/x", posix: true },
      { kind: "text", text: " and " },
      { kind: "path", path: "/Users/ann/code/app.ts", posix: true },
    ])
    expect(paths("GET /api/state, /home alone, a/home/u/x, and/or 1/2/3")).toEqual([])
  })

  test("not a path: relative, drive alone, globs, URLs, UNC", () => {
    expect(paths("src\\server\\app.ts C:\\ C:relative ax:\\y")).toEqual([])
    expect(paths("C:\\repos\\*\\bin\\*.exe /home/u/*.ts")).toEqual([])
    expect(paths("https://example.com/home/u/x file:///C:/x")).toEqual([])
    expect(paths("\\\\server\\share\\x //server/share")).toEqual([])
  })

  test("a URL and a path side by side", () => {
    expect(linkify("https://a.example/x C:\\y\\z")).toEqual([
      { kind: "link", url: "https://a.example/x" },
      { kind: "text", text: " " },
      { kind: "path", path: "C:\\y\\z", posix: false },
    ])
  })

  test("a preview cut inside a path keeps it as text", () => {
    expect(previewPieces("open C:\\repos\\long…")).toEqual([{ kind: "text", text: "open C:\\repos\\long…" }])
  })
})

describe("paths in rich text", () => {
  test("a path is one unit, so underscores in it are not emphasis", () => {
    expect(inline("open C:\\a_b\\c_d.md now")).toEqual([
      { kind: "text", text: "open " },
      { kind: "path", path: "C:\\a_b\\c_d.md", posix: false, code: false },
      { kind: "text", text: " now" },
    ])
  })

  test("a code span holding only a path, spaces included", () => {
    expect(inline("in `C:\\Program Files\\x` and `/home/u/my dir/`")).toEqual([
      { kind: "text", text: "in " },
      { kind: "path", path: "C:\\Program Files\\x", posix: false, code: true },
      { kind: "text", text: " and " },
      { kind: "path", path: "/home/u/my dir/", posix: true, code: true },
    ])
    expect(inline("`cd C:\\x`")).toEqual([{ kind: "code", text: "cd C:\\x" }])
  })

  test("marks and plain text keep their places", () => {
    const source = "a `C:\\x y` and C:\\z"
    expect(inlineMarks(source)).toEqual([{ kind: "code", start: 2, end: 10, open: 1, close: 1 }])
    expect(toPlainText(source)).toBe("a C:\\x y and C:\\z")
  })
})

test("codeSpanPath", () => {
  expect(codeSpanPath(" C:\\repos\\x\\ ")).toEqual({ path: "C:\\repos\\x\\", posix: false })
  expect(codeSpanPath("C:\\")).toBeNull()
  expect(codeSpanPath("C:\\x\\*.ts")).toBeNull()
  expect(codeSpanPath("/api/state")).toBeNull()
  expect(codeSpanPath(`C:\\${"a".repeat(1100)}`)).toBeNull()
})

test("POSIX paths open only away from Windows", () => {
  expect(posixPathsOpen("Mozilla/5.0 (Windows NT 10.0; Win64; x64)")).toBe(false)
  expect(posixPathsOpen("Mozilla/5.0 (X11; Linux x86_64)")).toBe(true)
  expect(posixPathsOpen("Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0)")).toBe(true)
})

test("open errors", () => {
  expect(openPathErrorFrom(404, { error: "not_found" })).toBe("not_found")
  expect(openPathErrorFrom(400, { error: "bad_path" })).toBe("bad_path")
  expect(openPathErrorFrom(403, { error: "forbidden" })).toBe("failed")
  expect(openPathErrorFrom(500, null)).toBe("failed")
  expect(openPathErrorText("not_found")).toBe("Not found")
  expect(openPathErrorFrom(404, { error: "editor_not_found" })).toBe("editor_not_found")
  expect(openPathErrorText("editor_not_found")).toBe("VS Code not found")
})

test("the editor check reads only a plain true", () => {
  expect(editorFoundFrom({ code: true })).toBe(true)
  expect(editorFoundFrom({ code: "yes" })).toBe(false)
  expect(editorFoundFrom(null)).toBe(false)
})

test("path menu offers VS Code only when found", () => {
  const opened: string[] = []
  const without = pathMenuItems(false, (app) => opened.push(app))
  expect(without.map((item) => item.label)).toEqual(["Show in folder"])
  const withCode = pathMenuItems(true, (app) => opened.push(app))
  expect(withCode.map((item) => item.label)).toEqual(["Show in folder", "Open in VS Code"])
  withCode.forEach((item) => item.onSelect())
  expect(opened).toEqual(["files", "code"])
})

test("path menu items have icons", () => {
  expect(pathMenuItems(true, () => undefined).map((item) => item.icon)).toEqual(["folder", "code"])
})
