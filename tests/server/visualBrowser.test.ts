import { fileURLToPath } from "node:url"
import { expect, test } from "vitest"
import { collectFacts, createPageChecker, findChromium } from "../../src/server/gates/visualBrowser.js"
import { tempDir } from "./tempDir.js"

const fixture = (name: string): string => fileURLToPath(new URL(`../fixtures/visual/${name}`, import.meta.url))
const chromium = findChromium()
const browser = chromium === null ? test.skip : test
const codes = (out: { state: string; errors?: { code: string; msg: string }[] }): string[] => (out.errors ?? []).map((e) => e.code)

test("the browser is looked for on PATH by name", () => {
  const have = new Set(["/b/chromium-browser", "/c/google-chrome"])
  expect(findChromium("/a:/b:/c", (f) => have.has(f))).toBe("/b/chromium-browser")
  expect(findChromium("/a", () => false)).toBeNull()
  expect(findChromium("/a::/b", (f) => f === "/b/chromium")).toBe("/b/chromium")
})

test("no browser, or a failing one, is 'not checked', never an error", async () => {
  expect(await createPageChecker({ find: () => null }).check("/x.html")).toEqual({ state: "not_checked", reason: "no browser found" })
  const out = await createPageChecker({ find: () => "/bin/chromium", facts: async () => Promise.reject(new Error("timed out")) }).check("/x.html")
  expect(out).toEqual({ state: "not_checked", reason: "timed out" })
})

test("one check runs at a time", async () => {
  let live = 0
  let most = 0
  const checker = createPageChecker({
    find: () => "/bin/chromium",
    facts: async () => {
      live++
      most = Math.max(most, live)
      await new Promise((r) => setTimeout(r, 20))
      live--
      return []
    },
  })
  await Promise.all([checker.check("/a.html"), checker.check("/b.html"), checker.check("/c.html")])
  expect(most).toBe(1)
})

browser("a good page passes and a bad one has errors", async () => {
  const tempRoot = await tempDir("vbrowser-")
  const checker = createPageChecker({ tempRoot })
  const good = await checker.check(fixture("good.html"))
  expect(good.state).toBe("checked")
  expect(codes(good)).toEqual([])
  const bad = await checker.check(fixture("bad.html"))
  expect(bad.state).toBe("checked")
  expect(codes(bad).length).toBeGreaterThan(0)
}, 60_000)

browser("inline links in a sentence pass; a mockup board is checked per frame", async () => {
  const tempRoot = await tempDir("vbrowser-")
  const checker = createPageChecker({ tempRoot })
  expect(codes(await checker.check(fixture("inline.html")))).toEqual([])
  expect(codes(await checker.check(fixture("board-good.html")))).toEqual([])
  const bad = await checker.check(fixture("board-bad.html"))
  const text = JSON.stringify(bad)
  expect(text).toContain("[390px frame]")
  expect(codes(bad)).toEqual(expect.arrayContaining(["h-overflow", "contrast"]))
}, 90_000)

browser("the shared kit is served to a page that links /kit/kit.css", async () => {
  const tempRoot = await tempDir("vbrowser-")
  const views = await collectFacts({ bin: chromium ?? "", file: fixture("kit.html"), tempRoot })
  const h1 = views[0]?.page.scope.texts.find((t) => t.at === "h1")
  expect(h1?.size).toBe(22)
  const checked = await createPageChecker({ tempRoot }).check(fixture("kit.html"))
  expect(codes(checked)).toEqual([])
}, 60_000)

browser("the browser and its profile folder are gone after a check, also on a timeout", async () => {
  const tempRoot = await tempDir("vbrowser-")
  const out = await createPageChecker({ tempRoot, timeoutMs: 50 }).check(fixture("good.html"))
  expect(out.state).toBe("not_checked")
  const { readdir } = await import("node:fs/promises")
  expect(await readdir(tempRoot)).toEqual([])
}, 30_000)
