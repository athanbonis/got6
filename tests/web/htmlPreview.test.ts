import { describe, expect, test, vi } from "vitest"
import { fileNameOf, isLargePage, LARGE_PAGE_BYTES, largePageText, isPreviewEsc, MAX_PREVIEW_CHIPS, pageName, pageUrl, PREVIEW_ESC_MESSAGE, previewLinks, previewStateFrom, shortPreviewPath, sizeText, type PreviewState } from "../../web/src/htmlPreview.js"
import { createPreviewCache, NOT_FOUND_CACHE_MS, PREVIEW_CACHE_MS } from "../../web/src/previewCache.js"
import { findHtmlLinks } from "../../web/src/localPaths.js"

function links(text: string) {
  return findHtmlLinks(text).map(({ path, query, hash }) => ({ path, query, hash }))
}

describe("findHtmlLinks", () => {
  test("keeps the query and hash after a Windows page path", () => {
    const text = "File: C:\\Users\\demo\\web\\.superpowers\\design\\settings-mock.html?view=states#top, done"
    const [link] = findHtmlLinks(text)
    expect(link).toMatchObject({ path: "C:\\Users\\demo\\web\\.superpowers\\design\\settings-mock.html", query: "?view=states", hash: "#top" })
    expect(text.slice(link.start, link.end)).toBe("C:\\Users\\demo\\web\\.superpowers\\design\\settings-mock.html?view=states#top")
  })

  test("finds posix paths and .htm, case-insensitively, without trailing punctuation", () => {
    expect(links("see /home/demo/a/.superpowers/design/x.HTM.")).toEqual([{ path: "/home/demo/a/.superpowers/design/x.HTM", query: "", hash: "" }])
    expect(links("(/tmp/a/p.html?x=1).")).toEqual([{ path: "/tmp/a/p.html", query: "?x=1", hash: "" }])
  })

  test("accepts file:/// URLs and decodes them", () => {
    expect(links("open file:///C:/Users/demo/my%20page.html?a=b")).toEqual([{ path: "C:\\Users\\demo\\my page.html", query: "?a=b", hash: "" }])
    expect(links("file:///home/demo/out/diff.html#L3")).toEqual([{ path: "/home/demo/out/diff.html", query: "", hash: "#L3" }])
  })

  test("skips other files, hosts, globs-like names and URLs", () => {
    expect(links("C:\\a\\notes.md and C:\\a\\page.html5 and C:\\a\\x.htmlx")).toEqual([])
    expect(links("file://server/share/a.html and https://example.com/a.html")).toEqual([])
    expect(links("/api/state.html")).toEqual([])
  })

  test("finds pages that are Markdown link targets", () => {
    const page = "C:\\Users\\demo\\Got6\\org\\repo\\.claude\\worktrees\\wt\\.superpowers\\design\\chat-polish.html"
    const text = `ready at [chat-polish.html](${page}), with toggles`
    const [link] = findHtmlLinks(text)
    expect(link).toMatchObject({ path: page, query: "", hash: "" })
    expect(text.slice(link.start, link.end)).toBe(page)
    expect(links("[x](<C:\\Path With Spaces\\a.html?v=1>)")).toEqual([{ path: "C:\\Path With Spaces\\a.html", query: "?v=1", hash: "" }])
    expect(links("[x](C:\\Path%20With%20Spaces\\a.html#top)")).toEqual([{ path: "C:\\Path With Spaces\\a.html", query: "", hash: "#top" }])
    expect(links("[x](C:/Users/demo\\design/a.html)")).toEqual([{ path: "C:\\Users\\demo\\design\\a.html", query: "", hash: "" }])
    expect(links("[x](</home/demo/my design/a.htm>)")).toEqual([{ path: "/home/demo/my design/a.htm", query: "", hash: "" }])
    expect(links("[x](file:///C:/a/b%20c.html?q)")).toEqual([{ path: "C:\\a\\b c.html", query: "?q", hash: "" }])
    expect(links("[x](C:\\a\\notes.md) [y](https://x.example/a.html) [z](<javascript:a.html>)")).toEqual([])
  })

  test("finds several in order", () => {
    expect(links("C:\\a\\one.html and /home/x/two.htm").map((link) => link.path)).toEqual(["C:\\a\\one.html", "/home/x/two.htm"])
  })
})

describe("preview helpers", () => {
  test("reads the route's answer", () => {
    expect(previewStateFrom({ token: "t", url: "http://127.0.0.2:5000/p/t/a.html", title: "A", bytes: 2048 })).toEqual({ kind: "ready", url: "http://127.0.0.2:5000/p/t/a.html", title: "A", bytes: 2048 })
    expect(previewStateFrom({ url: "http://127.0.0.1:5000/p/t/a.html", title: null, bytes: 1 })).toMatchObject({ kind: "ready", title: null })
    expect(previewStateFrom({ error: "not_found" })).toEqual({ kind: "not_found" })
    expect(previewStateFrom({ error: "too_large", bytes: 31 * 1024 * 1024 })).toEqual({ kind: "too_large", bytes: 31 * 1024 * 1024 })
    // Outside the allowed folders: an off chip says so, rather than a chip that vanishes after "Checking…".
    expect(previewStateFrom({ error: "not_allowed" })).toEqual({ kind: "not_allowed" })
    expect(previewStateFrom({ error: "forbidden" })).toEqual({ kind: "hidden" })
    expect(previewStateFrom({ url: "https://evil.example/p/x" })).toEqual({ kind: "hidden" })
    expect(previewStateFrom(null)).toEqual({ kind: "hidden" })
  })

  test("on another device: a public preview origin, or a note that previews open on the PC", () => {
    const token = "A".repeat(22)
    const url = `https://pc.example.ts.net:8443/p/${token}/a.html`
    expect(previewStateFrom({ url, title: null, bytes: 1 }, "http://192.168.1.5:4518")).toMatchObject({ kind: "ready", url })
    expect(previewStateFrom({ error: "on_pc" })).toEqual({ kind: "on_pc" })
    // Never the app's own origin, never plain http elsewhere, never a short token.
    expect(previewStateFrom({ url }, "https://pc.example.ts.net:8443")).toEqual({ kind: "hidden" })
    expect(previewStateFrom({ url: "http://127.0.0.1:5000/p/t/a.html" }, "http://127.0.0.1:5000")).toEqual({ kind: "hidden" })
    expect(previewStateFrom({ url: `http://pc.example.ts.net/p/${token}/a.html` })).toEqual({ kind: "hidden" })
    expect(previewStateFrom({ url: "https://pc.example.ts.net/p/x/a.html" })).toEqual({ kind: "hidden" })
    expect(previewStateFrom({ url: `https://u@pc.example.ts.net/p/${token}/a.html` })).toEqual({ kind: "hidden" })
  })

  test("accepts Esc only from its own frame", () => {
    const frame = {}
    expect(isPreviewEsc({ data: PREVIEW_ESC_MESSAGE, source: frame }, frame)).toBe(true)
    expect(isPreviewEsc({ data: PREVIEW_ESC_MESSAGE, source: {} }, frame)).toBe(false)
    expect(isPreviewEsc({ data: "other", source: frame }, frame)).toBe(false)
    expect(isPreviewEsc({ data: PREVIEW_ESC_MESSAGE, source: null }, null)).toBe(false)
    expect(isPreviewEsc({ data: PREVIEW_ESC_MESSAGE, source: undefined }, undefined)).toBe(false)
  })

  test("names, short paths, sizes and URLs", () => {
    expect(fileNameOf("C:\\a\\b\\mock.html")).toBe("mock.html")
    expect(fileNameOf("/a/b.htm")).toBe("b.htm")
    expect(pageName("/a/site/index.html")).toBe("site")
    expect(pageName("C:\\a\\site\\index.htm")).toBe("site")
    expect(pageName("/a/report.html")).toBe("report")
    expect(pageName("index.html")).toBe("index")
    expect(shortPreviewPath("C:\\Users\\demo\\Got6\\x.html?v=1")).toBe("~\\Got6\\x.html?v=1")
    expect(shortPreviewPath("/home/demo/x.html")).toBe("~/x.html")
    expect(shortPreviewPath("D:\\x.html")).toBe("D:\\x.html")
    expect(sizeText(900)).toBe("900 B")
    expect(sizeText(18 * 1024)).toBe("18 KB")
    expect(sizeText(31 * 1024 * 1024)).toBe("31 MB")
    expect(pageUrl("http://127.0.0.2:1/p/t/a.html", "?v=1", "#h")).toBe("http://127.0.0.2:1/p/t/a.html?v=1#h")
  })
})

describe("previewLinks", () => {
  test("drops repeats and keeps at most four", () => {
    const text = "C:\\a\\1.html C:\\a\\1.html C:\\a\\1.html?v=2 C:\\a\\2.html C:\\a\\3.html C:\\a\\4.html"
    expect(previewLinks(findHtmlLinks(text)).map((link) => `${link.path}${link.query}`)).toEqual(["C:\\a\\1.html", "C:\\a\\1.html?v=2", "C:\\a\\2.html", "C:\\a\\3.html"])
    expect(MAX_PREVIEW_CHIPS).toBe(4)
  })
})

describe("createPreviewCache", () => {
  const ready: PreviewState = { kind: "ready", url: "http://127.0.0.2:1/p/t/a.html", title: null, bytes: 1 }

  test("asks once per path, also while a request is in flight", async () => {
    const cache = createPreviewCache(() => 0)
    const ask = vi.fn(async () => ready)
    const [a, b] = await Promise.all([cache.load("p", ask), cache.load("p", ask)])
    expect(a).toEqual(ready)
    expect(b).toEqual(ready)
    expect(await cache.load("p", ask)).toEqual(ready)
    expect(cache.get("p")).toEqual(ready)
    expect(ask).toHaveBeenCalledTimes(1)
  })

  test("keeps route answers, not failures", async () => {
    const cache = createPreviewCache(() => 0)
    expect(await cache.load("gone", async () => ({ kind: "not_found" }))).toEqual({ kind: "not_found" })
    expect(cache.get("gone")).toEqual({ kind: "not_found" })
    expect(await cache.load("down", async () => null)).toEqual({ kind: "hidden" })
    expect(await cache.load("throws", () => Promise.reject(new Error("x")))).toEqual({ kind: "hidden" })
    expect(cache.get("down")).toBeNull()
    expect(cache.get("throws")).toBeNull()
  })

  test("asks again soon after Not found, so a page written later still gets a preview", async () => {
    let at = 0
    const cache = createPreviewCache(() => at)
    const path = String.raw`C:\Users\dev\Got6\org\tool\.claude\worktrees\tool\.superpowers\design\live-graph-mock.html`
    const ask = vi.fn<() => Promise<PreviewState>>().mockResolvedValueOnce({ kind: "not_found" }).mockResolvedValueOnce(ready)
    expect(await cache.load(path, ask)).toEqual({ kind: "not_found" })
    at = NOT_FOUND_CACHE_MS - 1
    expect(cache.get(path)).toEqual({ kind: "not_found" })
    at = NOT_FOUND_CACHE_MS
    expect(await cache.load(path, ask)).toEqual(ready)
    expect(ask).toHaveBeenCalledTimes(2)
  })

  test("asks again once an answer is old", async () => {
    let at = 0
    const cache = createPreviewCache(() => at)
    const ask = vi.fn(async () => ready)
    await cache.load("p", ask)
    at = PREVIEW_CACHE_MS
    expect(cache.get("p")).toBeNull()
    await cache.load("p", ask)
    expect(ask).toHaveBeenCalledTimes(2)
  })
})

test("a page over 5 MB waits for a tap; smaller ones load at once", () => {
  expect(LARGE_PAGE_BYTES).toBe(5 * 1024 * 1024)
  expect(isLargePage(LARGE_PAGE_BYTES)).toBe(false)
  expect(isLargePage(LARGE_PAGE_BYTES + 1)).toBe(true)
  expect(isLargePage(0)).toBe(false)
  expect(isLargePage(Number.NaN)).toBe(false)
  expect(largePageText(12 * 1024 * 1024)).toBe("Large page (12 MB). It may be slow to open.")
})
