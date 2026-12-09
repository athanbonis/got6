import { expect, test } from "vitest"
import { linkify, previewPieces, safeHref, type Piece } from "../../web/src/linkify.js"

function joined(pieces: Piece[]): string {
  return pieces.map((piece) => (piece.kind === "text" ? piece.text : piece.kind === "link" ? piece.url : piece.path)).join("")
}

function links(text: string): string[] {
  return linkify(text).flatMap((piece) => (piece.kind === "link" ? [piece.url] : []))
}

test("plain text is one text piece", () => {
  expect(linkify("no links here")).toEqual([{ kind: "text", text: "no links here" }])
  expect(linkify("")).toEqual([])
})

test("one URL in the middle", () => {
  expect(linkify("see https://example.com/a for it")).toEqual([
    { kind: "text", text: "see " },
    { kind: "link", url: "https://example.com/a" },
    { kind: "text", text: " for it" },
  ])
})

test("several URLs, at the very start and end", () => {
  const text = "http://a.example/x and https://b.example\nhttps://c.example/y"
  expect(linkify(text)).toEqual([
    { kind: "link", url: "http://a.example/x" },
    { kind: "text", text: " and " },
    { kind: "link", url: "https://b.example" },
    { kind: "text", text: "\n" },
    { kind: "link", url: "https://c.example/y" },
  ])
})

test("trailing punctuation stays outside the link", () => {
  for (const mark of [".", ",", ";", ":", "!", "?", ")", "]", '"', "'", "”", "’", "?!", ").", "\"."]) {
    const text = `go to https://example.com/p${mark}`
    expect(links(text)).toEqual(["https://example.com/p"])
    expect(joined(linkify(text))).toBe(text)
  }
})

test("brackets and quotes the URL opened are kept", () => {
  expect(links("https://en.wikipedia.org/wiki/A_(b)")).toEqual(["https://en.wikipedia.org/wiki/A_(b)"])
  expect(links("(see https://en.wikipedia.org/wiki/A_(b))")).toEqual(["https://en.wikipedia.org/wiki/A_(b)"])
  expect(links("https://example.com/[x]")).toEqual(["https://example.com/[x]"])
  expect(links("(https://example.com/a)")).toEqual(["https://example.com/a"])
})

test("markdown wrappers are not interpreted but the URL inside is linked", () => {
  expect(linkify("<https://example.com/a>")).toEqual([
    { kind: "text", text: "<" },
    { kind: "link", url: "https://example.com/a" },
    { kind: "text", text: ">" },
  ])
  expect(linkify("[docs](https://example.com/d)")).toEqual([
    { kind: "text", text: "[docs](" },
    { kind: "link", url: "https://example.com/d" },
    { kind: "text", text: ")" },
  ])
})

test("other schemes, bare domains and www stay text", () => {
  for (const text of ["javascript:alert(1)", "data:text/html,hi", "file:///C:/x", "ftp://example.com", "example.com/a", "www.example.com", "https://", "https://."]) {
    expect(links(text)).toEqual([])
    expect(joined(linkify(text))).toBe(text)
  }
  expect(links("xhttps://example.com")).toEqual([])
})

test("query and hash are part of the link", () => {
  expect(links("open https://example.com/s?q=a+b&x=1#part now")).toEqual(["https://example.com/s?q=a+b&x=1#part"])
})

test("long text is fast and joins back to the same text", () => {
  const unit = "Some words https://example.com/path?x=1 and more (see https://x.example/a_(b)). "
  const text = unit.repeat(Math.ceil(10_000 / unit.length)).slice(0, 10_000)
  const started = performance.now()
  const pieces = linkify(text)
  expect(performance.now() - started).toBeLessThan(100)
  expect(joined(pieces)).toBe(text)
})

test("no catastrophic slowdown on long runs of colons, slashes or closers", () => {
  for (const text of [
    ":".repeat(50_000),
    "/".repeat(50_000),
    "https:" + "/".repeat(50_000),
    "https://" + ":".repeat(50_000),
    "https://a" + ")".repeat(50_000),
    "http:".repeat(20_000),
  ]) {
    const started = performance.now()
    const pieces = linkify(text)
    expect(performance.now() - started).toBeLessThan(200)
    expect(joined(pieces)).toBe(text)
  }
})

test("safeHref accepts only http and https URLs", () => {
  expect(safeHref("https://example.com/a")).toBe("https://example.com/a")
  expect(safeHref("HTTP://example.com")).toBe("HTTP://example.com")
  expect(safeHref("javascript:alert(1)")).toBeNull()
  expect(safeHref("https://")).toBeNull()
  expect(safeHref("not a url")).toBeNull()
})

test("previewPieces never links a URL cut by the preview", () => {
  expect(previewPieces("read https://example.com/very/lo…")).toEqual([{ kind: "text", text: "read https://example.com/very/lo…" }])
  expect(previewPieces("https://example.com/a is up")).toEqual([
    { kind: "link", url: "https://example.com/a" },
    { kind: "text", text: " is up" },
  ])
  expect(previewPieces("https://example.com/a then more…")).toEqual([
    { kind: "link", url: "https://example.com/a" },
    { kind: "text", text: " then more…" },
  ])
})

test("previewPieces never links a URL the cut ran into, even after stripped punctuation", () => {
  for (const preview of [
    "see https://example.com/search?…",
    "see https://github.…",
    "see https://host.example:…",
    "see https://example.com/x)…",
  ]) {
    expect(previewPieces(preview)).toEqual([{ kind: "text", text: preview }])
  }
})

test("previewPieces keeps a complete URL that ends well before the cut", () => {
  expect(previewPieces("see https://example.com/a. Then a much longer sentence that got c…")).toEqual([
    { kind: "text", text: "see " },
    { kind: "link", url: "https://example.com/a" },
    { kind: "text", text: ". Then a much longer sentence that got c…" },
  ])
})

test("bold markers around a URL stay text", () => {
  expect(linkify("**https://a.example/a**")).toEqual([
    { kind: "text", text: "**" },
    { kind: "link", url: "https://a.example/a" },
    { kind: "text", text: "**" },
  ])
  expect(linkify("__https://a.example/a__")).toEqual([
    { kind: "text", text: "__" },
    { kind: "link", url: "https://a.example/a" },
    { kind: "text", text: "__" },
  ])
  expect(links("https://a.example/snake_")).toEqual(["https://a.example/snake"])
  expect(links("xhttps://a.example/a")).toEqual([])
})
