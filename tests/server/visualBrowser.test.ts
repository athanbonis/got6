import { chmod, readdir, readFile, writeFile } from "node:fs/promises"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { expect, test, vi } from "vitest"
import { browserCandidates, browserTmp, collectFacts, createPageChecker, findChromium, isKitCssUrl } from "../../src/server/gates/visualBrowser.js"
import { tempDir } from "./tempDir.js"

const fixture = (name: string): string => fileURLToPath(new URL(`../fixtures/visual/${name}`, import.meta.url))
const chromium = findChromium()
const browser = chromium === null ? test.skip : test
const codes = (out: { state: string; errors?: { code: string; msg: string }[] }): string[] => (out.errors ?? []).map((e) => e.code)

test("the browser is looked for on PATH by name", () => {
  const have = new Set(["/b/chromium-browser", "/c/google-chrome"])
  expect(findChromium({ PATH: "/a:/b:/c" }, "linux", (f) => have.has(f))).toBe("/b/chromium-browser")
  expect(findChromium({ PATH: "/a" }, "linux", () => false)).toBeNull()
  expect(findChromium({ PATH: "/a::/b" }, "linux", (f) => f === "/b/chromium")).toBe("/b/chromium")
})

test("on Windows, Path in any case and the usual Chrome and Edge places are looked at", () => {
  const env = { Path: 'C:\\a;"C:\\b";', LOCALAPPDATA: "C:\\Users\\u\\AppData\\Local", "ProgramFiles(x86)": "C:\\Program Files (x86)" }
  expect(findChromium(env, "win32", (f) => f === "C:\\b\\msedge.exe")).toBe("C:\\b\\msedge.exe")
  const edge = "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe"
  expect(findChromium(env, "win32", (f) => f === edge)).toBe(edge)
  expect(browserCandidates(env, "win32").slice(0, 2)).toEqual(["C:\\a\\chrome.exe", "C:\\a\\msedge.exe"])
  expect(findChromium({}, "win32", () => true)).toBeNull()
})

test("on macOS, the Chrome app is found when it is not on PATH", () => {
  const app = "/Users/u/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
  expect(findChromium({ PATH: "/usr/bin", HOME: "/Users/u" }, "darwin", (f) => f === app)).toBe(app)
  expect(findChromium({ PATH: "/usr/bin" }, "linux", (f) => f.includes(".app/"))).toBeNull()
})

test("the kit's address is known also for a page on a Windows drive", () => {
  expect(isKitCssUrl("file:///kit/kit.css")).toBe(true)
  expect(isKitCssUrl("file:///C:/kit/kit.css")).toBe(true)
  expect(isKitCssUrl("file:///home/u/kit/kit.css")).toBe(false)
  expect(isKitCssUrl("file:///C:/kit/kitXcss")).toBe(false)
  expect(isKitCssUrl("https://x.dev/kit/kit.css")).toBe(false)
})

test("the browser's temp folder is its profile, by a short path where a socket lives there", () => {
  expect(browserTmp("/a/very/deep/profile", "linux")).toBe(".")
  expect(browserTmp("/a/very/deep/profile", "darwin")).toBe(".")
  expect(browserTmp("C:\\t\\profile", "win32")).toBe("C:\\t\\profile")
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

browser("a mockup page with a wrapping contents line, data: images and a tap-to-enlarge script passes", async () => {
  const tempRoot = await tempDir("vbrowser-")
  const checker = createPageChecker({ tempRoot })
  const out = await checker.check(fixture("mockup.html"))
  expect(out.state).toBe("checked")
  // The contents links are small (a warning), and a link wrapped onto two lines on a phone does not overlap its neighbours.
  expect(codes(out)).toEqual([])
  expect(JSON.stringify(out)).toContain("tap-target")
  expect(codes(await checker.check(fixture("bad.html")))).not.toEqual([])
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
  expect(await readdir(tempRoot)).toEqual([])
}, 30_000)

// A stand-in browser: notes its pid, fills its profile and points DevTools at a closed port, so the check throws mid-way.
const posix = process.platform === "win32" ? test.skip : test
const FAKE = `const fs = require("node:fs"), path = require("node:path")
const dir = process.argv.find((a) => a.startsWith("--user-data-dir=")).slice(16)
fs.writeFileSync(process.env.FAKE_PID_FILE, String(process.pid))
fs.mkdirSync(path.join(dir, "Default"))
fs.writeFileSync(path.join(dir, "Default", "Cookies"), "x")
fs.writeFileSync(path.join(dir, "DevToolsActivePort"), "1\\n/devtools/browser/none")
setInterval(() => {}, 1000)
`

const gone = (pid: number): boolean => {
  try {
    process.kill(pid, 0)
    return false
  } catch {
    return true
  }
}

posix("the profile folder is removed and the browser killed when the check throws", async () => {
  const tempRoot = await tempDir("vbrowser-")
  const tools = await tempDir("vbrowser-bin-")
  const bin = path.join(tools, "chromium")
  await writeFile(bin, `#!${process.execPath}\n${FAKE}`)
  await chmod(bin, 0o755)
  vi.stubEnv("FAKE_PID_FILE", path.join(tools, "pid"))
  try {
    await expect(collectFacts({ bin, file: fixture("good.html"), tempRoot })).rejects.toThrow("no connection")
  } finally {
    vi.unstubAllEnvs()
  }
  expect(await readdir(tempRoot)).toEqual([])
  const pid = Number(await readFile(path.join(tools, "pid"), "utf8"))
  await vi.waitFor(() => expect(gone(pid)).toBe(true))
})

test("the profile folder is removed when the browser cannot start", async () => {
  const tempRoot = await tempDir("vbrowser-")
  await expect(collectFacts({ bin: path.join(tempRoot, "no-such-browser"), file: fixture("good.html"), tempRoot })).rejects.toThrow()
  expect(await readdir(tempRoot)).toEqual([])
  await expect(collectFacts({ bin: "", file: fixture("good.html"), tempRoot })).rejects.toThrow()
  expect(await readdir(tempRoot)).toEqual([])
})

// A stand-in browser that writes its DevTools file after a delay (to a closed port), never, or exits at once.
const SLOW = `const fs = require("node:fs"), path = require("node:path")
const dir = process.argv.find((a) => a.startsWith("--user-data-dir=")).slice(16)
const wait = Number(process.env.FAKE_START_MS)
if (wait < 0) process.exit(3)
setTimeout(() => fs.writeFileSync(path.join(dir, "DevToolsActivePort"), "1\\n/devtools/browser/none"), wait)
setInterval(() => {}, 1000)
`

async function slowBrowser(): Promise<string> {
  const tools = await tempDir("vbrowser-bin-")
  const bin = path.join(tools, "chromium")
  await writeFile(bin, `#!${process.execPath}\n${SLOW}`)
  await chmod(bin, 0o755)
  return bin
}

posix("a slow browser start has its own wait and does not use up the check's time", async () => {
  const tempRoot = await tempDir("vbrowser-")
  const bin = await slowBrowser()
  vi.stubEnv("FAKE_START_MS", "600")
  try {
    // Started after 600 ms with a 200 ms check: it gets as far as connecting, so it was not timed out.
    await expect(collectFacts({ bin, file: fixture("good.html"), tempRoot, timeoutMs: 200, startTimeoutMs: 5_000 })).rejects.toThrow("no connection")
    await expect(collectFacts({ bin, file: fixture("good.html"), tempRoot, startTimeoutMs: 200 })).rejects.toThrow("browser did not start")
    vi.stubEnv("FAKE_START_MS", "-1")
    const started = Date.now()
    await expect(collectFacts({ bin, file: fixture("good.html"), tempRoot })).rejects.toThrow("browser exited (3)")
    expect(Date.now() - started).toBeLessThan(5_000)
  } finally {
    vi.unstubAllEnvs()
  }
  expect(await readdir(tempRoot)).toEqual([])
})
