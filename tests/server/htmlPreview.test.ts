import { mkdir, realpath, rm, symlink, writeFile } from "node:fs/promises"
import http from "node:http"
import path from "node:path"
import Fastify, { type FastifyInstance } from "fastify"
import { afterEach, beforeEach, describe, expect, test } from "vitest"
import { buildApp } from "../../src/server/http/app.js"
import { MAX_VISUAL_BYTES, checkPreviewPath, designFolderIn, hasStreamName, isBelow, MAX_PREVIEW_BYTES, plainPreviewPath, titleFromHtml } from "../../src/server/previews/htmlPreview.js"
import { got6Origins, previewRootsOf, registerHtmlPreviewRoute } from "../../src/server/previews/htmlPreviewRoutes.js"
import { readKitCss } from "../../src/server/kit/kitAssets.js"
import type { DevicePreviewConfig } from "../../src/server/previews/devicePreviews.js"
import {
  assetSegments,
  createPreviewServer,
  createPreviewTokens,
  ESC_SCRIPT,
  injectEscScript,
  previewCsp,
  PREVIEW_TOKEN_TTL_MS,
  type PreviewServer,
  type PreviewTokens,
} from "../../src/server/previews/previewServer.js"
import { createPoller } from "../../src/server/engine/poller.js"
import { openProfile } from "../../src/server/settings/profile.js"
import { openSpaceHomes } from "../../src/server/spaces/spaceHomes.js"
import { openStore } from "../../src/server/messages/store.js"
import { fakeEngine, sampleSnapshot } from "./fakes.js"
import { pageHeaders, sessionHeaders } from "./session.js"
import { tempDir } from "./tempDir.js"

const IS_WINDOWS = process.platform === "win32"
const KEY = "session-key-123"

let dir: string
let root: string
let design: string

beforeEach(async () => {
  dir = await realpath(await tempDir("got6-preview-"))
  root = path.join(dir, "root")
  design = path.join(root, ".superpowers", "design")
  await mkdir(path.join(design, "sub"), { recursive: true })
  await writeFile(path.join(design, "mock.html"), "<!doctype html><html><head><title>Settings &amp; <b>states</b></title></head><body>hi</body></html>")
  await writeFile(path.join(design, "sub", "page.htm"), "<p>no title</p>")
  await writeFile(path.join(design, "style.css"), "body{color:red}")
  await writeFile(path.join(design, "notes.txt"), "secret")
  await writeFile(path.join(root, "outside.html"), "<p>outside</p>")
})
afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

async function tryLink(target: string, link: string, type: "junction" | "file"): Promise<boolean> {
  try {
    await symlink(target, link, type)
    return true
  } catch {
    return false
  }
}

describe("checkPreviewPath", () => {
  test("allows an html file in the design folder and its subfolders", async () => {
    const ok = await checkPreviewPath(path.join(design, "mock.html"), [root])
    expect(ok).toMatchObject({ ok: true, folder: design, file: path.join(design, "mock.html") })
    expect(await checkPreviewPath(path.join(design, "sub", "page.htm"), [root])).toMatchObject({ ok: true, folder: design })
  })

  test("allows any page under a root, with its own folder as the asset folder", async () => {
    expect(await checkPreviewPath(path.join(root, "outside.html"), [root])).toMatchObject({ ok: true, folder: root })
    const mockups = path.join(root, "docs", "mockups")
    await mkdir(mockups, { recursive: true })
    await writeFile(path.join(mockups, "a.html"), "<p>a</p>")
    expect(await checkPreviewPath(path.join(mockups, "a.html"), [root])).toMatchObject({ ok: true, folder: mockups, file: path.join(mockups, "a.html") })
  })

  test("refuses pages in dot folders or named as dotfiles, outside a design folder", async () => {
    for (const parts of [[".git", "x.html"], [".superpowers", "x.html"], ["a", ".hidden", "x.html"], [".page.html"]]) {
      const file = path.join(root, ...parts)
      await mkdir(path.dirname(file), { recursive: true })
      await writeFile(file, "<p>x</p>")
      expect(await checkPreviewPath(file, [root])).toEqual({ ok: false, error: "not_allowed" })
    }
  })

  test("refuses other roots and other extensions", async () => {
    expect(await checkPreviewPath(path.join(design, "mock.html"), [path.join(dir, "elsewhere")])).toEqual({ ok: false, error: "not_allowed" })
    expect(await checkPreviewPath(path.join(design, "notes.txt"), [root])).toEqual({ ok: false, error: "not_allowed" })
    expect(await checkPreviewPath(path.join(design, "missing.html"), [root])).toEqual({ ok: false, error: "not_found" })
    expect(await checkPreviewPath("mock.html", [root])).toEqual({ ok: false, error: "not_allowed" })
    expect(await checkPreviewPath(42, [root])).toEqual({ ok: false, error: "not_allowed" })
  })

  test("refuses .. that climbs out of the root", async () => {
    await writeFile(path.join(dir, "above.html"), "<p>above</p>")
    const climbing = `${design}${path.sep}..${path.sep}..${path.sep}..${path.sep}above.html`
    expect(await checkPreviewPath(climbing, [root])).toEqual({ ok: false, error: "not_allowed" })
  })

  test("refuses a directory named like a page", async () => {
    await mkdir(path.join(design, "folder.html"))
    expect(await checkPreviewPath(path.join(design, "folder.html"), [root])).toEqual({ ok: false, error: "not_allowed" })
  })

  test("refuses a file over 5 MB with its size", async () => {
    expect(MAX_PREVIEW_BYTES).toBe(25 * 1024 * 1024)
    expect(MAX_VISUAL_BYTES).toBe(5 * 1024 * 1024)
    await writeFile(path.join(design, "six.html"), Buffer.alloc(6 * 1024 * 1024, 32))
    expect((await checkPreviewPath(path.join(design, "six.html"), [root])).ok).toBe(true)
    await writeFile(path.join(design, "big.html"), Buffer.alloc(MAX_PREVIEW_BYTES + 1, 32))
    expect(await checkPreviewPath(path.join(design, "big.html"), [root])).toEqual({ ok: false, error: "too_large", bytes: MAX_PREVIEW_BYTES + 1 })
  })

  test("refuses UNC, device and stream paths", async () => {
    for (const bad of ["\\\\server\\share\\.superpowers\\design\\a.html", "\\\\?\\C:\\x\\.superpowers\\design\\a.html", "//server/share/a.html"]) {
      expect(plainPreviewPath(bad)).toBe(false)
      expect(await checkPreviewPath(bad, [root])).toEqual({ ok: false, error: "not_allowed" })
    }
    expect(hasStreamName("C:\\x\\a.html:evil.html", "win32")).toBe(true)
    expect(hasStreamName("C:\\x\\a.html", "win32")).toBe(false)
    expect(hasStreamName("/x/a:b.html", "linux")).toBe(false)
  })

  test.runIf(IS_WINDOWS)("refuses an alternate data stream on Windows", async () => {
    expect(await checkPreviewPath(`${path.join(design, "mock.html")}:hidden.html`, [root])).toEqual({ ok: false, error: "not_allowed" })
  })

  test.runIf(IS_WINDOWS)("matches the design folder and the root case-insensitively on Windows", async () => {
    const upper = path.join(root.toUpperCase(), ".SUPERPOWERS", "DESIGN", "MOCK.HTML")
    expect(await checkPreviewPath(upper, [root.toLowerCase()])).toMatchObject({ ok: true, folder: design })
    expect(isBelow("C:\\A\\B", "c:\\a\\b\\c.html", "win32")).toBe(true)
  })

  test("refuses a link inside the design folder that points out of it", async () => {
    const secret = path.join(dir, "secret")
    await mkdir(secret)
    await writeFile(path.join(secret, "s.html"), "<p>secret</p>")
    if (!(await tryLink(secret, path.join(design, "escape"), "junction"))) return
    expect(await checkPreviewPath(path.join(design, "escape", "s.html"), [root])).toEqual({ ok: false, error: "not_allowed" })
  })

  test("refuses a design folder that is itself a link", async () => {
    const other = path.join(dir, "other")
    const elsewhere = path.join(dir, "elsewhere-design")
    await mkdir(path.join(other, ".superpowers"), { recursive: true })
    await mkdir(elsewhere)
    await writeFile(path.join(elsewhere, "x.html"), "<p>x</p>")
    if (!(await tryLink(elsewhere, path.join(other, ".superpowers", "design"), "junction"))) return
    expect(await checkPreviewPath(path.join(other, ".superpowers", "design", "x.html"), [other])).toEqual({ ok: false, error: "not_allowed" })
  })

  test("allows a design folder at any depth inside a root, such as a nested worktree", async () => {
    const nested = path.join(root, "org", "repo", ".claude", "worktrees", "wt", ".superpowers", "design")
    await mkdir(nested, { recursive: true })
    await writeFile(path.join(nested, "chat-polish.html"), "<p>nested</p>")
    expect(await checkPreviewPath(path.join(nested, "chat-polish.html"), [root])).toMatchObject({ ok: true, folder: nested })
    // The nearest design folder wins when they nest.
    const inner = path.join(design, "x", ".superpowers", "design")
    await mkdir(inner, { recursive: true })
    await writeFile(path.join(inner, "a.html"), "<p>a</p>")
    expect(await checkPreviewPath(path.join(inner, "a.html"), [root])).toMatchObject({ ok: true, folder: inner })
  })

  test("folders not literally named .superpowers/design are plain folders: their own folder, or refused with a dot", async () => {
    for (const parts of [["superpowers", "design"], ["design"]]) {
      const folder = path.join(root, "deep", ...parts)
      await mkdir(folder, { recursive: true })
      await writeFile(path.join(folder, "p.html"), "<p>p</p>")
      expect(await checkPreviewPath(path.join(folder, "p.html"), [root])).toMatchObject({ ok: true, folder })
    }
    for (const parts of [[".superpowers", "designs"], [".superpowers"], [".superpowers", "x", "design"]]) {
      const folder = path.join(root, "deep", ...parts)
      await mkdir(folder, { recursive: true })
      await writeFile(path.join(folder, "p.html"), "<p>p</p>")
      expect(await checkPreviewPath(path.join(folder, "p.html"), [root])).toEqual({ ok: false, error: "not_allowed" })
    }
  })

  test("refuses a link between the root and a nested design folder", async () => {
    const outside = path.join(dir, "outside-wt")
    await mkdir(path.join(outside, ".superpowers", "design"), { recursive: true })
    await writeFile(path.join(outside, ".superpowers", "design", "o.html"), "<p>o</p>")
    await mkdir(path.join(root, "worktrees"), { recursive: true })
    if (!(await tryLink(outside, path.join(root, "worktrees", "wt"), "junction"))) return
    expect(await checkPreviewPath(path.join(root, "worktrees", "wt", ".superpowers", "design", "o.html"), [root])).toEqual({ ok: false, error: "not_allowed" })
  })

  test("designFolderIn finds the nearest design folder below the root only", () => {
    expect(designFolderIn("C:\\F", "C:\\F\\a\\.Superpowers\\DESIGN\\p.html", "win32")).toBe("C:\\F\\a\\.Superpowers\\DESIGN")
    expect(designFolderIn("/f", "/f/a/.Superpowers/design/p.html", "linux")).toBeNull()
    expect(designFolderIn("/f", "/f/a/.superpowers/design/p.html", "linux")).toBe("/f/a/.superpowers/design")
    expect(designFolderIn("/f", "/f/.superpowers/design", "linux")).toBeNull()
    expect(designFolderIn("/f", "/g/.superpowers/design/p.html", "linux")).toBeNull()
    expect(designFolderIn("/f/a", "/f/.superpowers/design/a/p.html", "linux")).toBeNull()
  })

  test("refuses an .html link to a file of another type", async () => {
    if (!(await tryLink(path.join(design, "notes.txt"), path.join(design, "notes.html"), "file"))) return
    expect(await checkPreviewPath(path.join(design, "notes.html"), [root])).toEqual({ ok: false, error: "not_allowed" })
  })
})

describe("titleFromHtml", () => {
  test("takes the first title's text, without tags, entities decoded, capped", () => {
    expect(titleFromHtml("<title>Settings &amp; <b>states</b></title><title>second</title>")).toBe("Settings & states")
    expect(titleFromHtml("<TITLE>\n  a\tb\u0007 </TITLE>")).toBe("a b")
    expect(titleFromHtml("<title>  </title>")).toBeNull()
    expect(titleFromHtml("<p>none</p>")).toBeNull()
    expect(titleFromHtml(`<title>${"x".repeat(500)}</title>`)?.length).toBe(120)
  })
})

describe("previewRootsOf and got6Origins", () => {
  test("lists the managed root, space folders and agent folders once each", () => {
    const snapshot = sampleSnapshot()
    const roots = previewRootsOf(snapshot, { managedRoot: "C:/m", homeOf: (space) => (space.id === "w1" ? "C:/home" : null), extraFoldersOf: (agent) => (agent.name === "alpha" ? ["C:/extra"] : []) })
    expect(roots).toEqual(["C:/m", "C:/home", "C:/work/alpha", "C:/extra", "C:/work/beta", ...roots.slice(5)])
    expect(new Set(roots).size).toBe(roots.length)
    expect(previewRootsOf(null, { homeOf: () => null, extraFoldersOf: () => [] })).toEqual([])
  })

  test("frames are allowed only from Got6's own port", () => {
    expect(got6Origins({ address: "127.0.0.1", family: "IPv4", port: 4517 })).toEqual(["http://127.0.0.1:4517", "http://localhost:4517"])
    expect(got6Origins(null)).toEqual([])
  })
})

describe("preview tokens", () => {
  test("are 128-bit, map to one folder, are reused and expire after a day", () => {
    let now = 1_000
    const tokens = createPreviewTokens(() => now)
    const token = tokens.issue("/a")
    expect(token).toMatch(/^[A-Za-z0-9_-]{22}$/)
    expect(tokens.folderOf(token)).toBe("/a")
    expect(tokens.issue("/a")).toBe(token)
    expect(tokens.issue("/b")).not.toBe(token)
    expect(tokens.folderOf("nope")).toBeNull()
    now += PREVIEW_TOKEN_TTL_MS - 30 * 60 * 1000
    // Too close to its end to hand out again.
    expect(tokens.issue("/a")).not.toBe(token)
    now += 30 * 60 * 1000
    expect(tokens.folderOf(token)).toBeNull()
  })
})

describe("preview helpers", () => {
  test("the CSP sandboxes the page and allows framing only by Got6", () => {
    const csp = previewCsp(["http://127.0.0.1:1"])
    expect(csp).toContain("sandbox allow-scripts;")
    expect(csp).toContain("connect-src 'none'")
    expect(csp).toContain("frame-ancestors http://127.0.0.1:1")
    expect(previewCsp([])).toContain("frame-ancestors 'none'")
  })

  test("the Esc script goes after <head>, never before the doctype", () => {
    expect(injectEscScript("<!doctype html><html><head><title>t</title>")).toBe(`<!doctype html><html><head>${ESC_SCRIPT}<title>t</title>`)
    expect(injectEscScript("<!DOCTYPE html><p>x")).toBe(`<!DOCTYPE html>${ESC_SCRIPT}<p>x`)
    expect(injectEscScript("<p>x")).toBe(`${ESC_SCRIPT}<p>x`)
  })

  test("asset paths refuse escapes and odd segments", () => {
    const token = "A".repeat(22)
    expect(assetSegments(`/p/${token}/sub/a.css`)).toEqual({ token, segments: ["sub", "a.css"] })
    for (const bad of [`/p/${token}/../x.html`, `/p/${token}/%2e%2e/x.html`, `/p/${token}/a%2fb.html`, `/p/${token}/a%5cb.html`, `/p/${token}/a.html:x`, `/p/${token}/`, `/p/${token}`, `/p/short/a.html`, `/q/${token}/a.html`, `/p/${token}/%zz`]) {
      expect(assetSegments(bad)).toBeNull()
    }
  })
})

interface Got {
  status: number
  headers: http.IncomingHttpHeaders
  body: string
}

function get(url: string, options: { method?: string; host?: string } = {}): Promise<Got> {
  const target = new URL(url)
  return new Promise((resolve, reject) => {
    const req = http.request(
      { host: target.hostname, port: target.port, path: `${target.pathname}${target.search}`, method: options.method ?? "GET", headers: { host: options.host ?? target.host, cookie: "hc_key=secret" } },
      (res) => {
        const chunks: Buffer[] = []
        res.on("data", (chunk: Buffer) => chunks.push(chunk))
        res.on("end", () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks).toString("utf8") }))
      },
    )
    req.on("error", reject)
    req.end()
  })
}

describe("preview server", () => {
  let tokens: PreviewTokens
  let server: PreviewServer
  let base: string

  beforeEach(async () => {
    tokens = createPreviewTokens()
    server = createPreviewServer({ tokens, frameAncestors: () => ["http://127.0.0.1:4517"] })
    base = await server.urlFor(tokens.issue(design), "")
  })
  afterEach(async () => {
    await server.close()
  })

  test("serves the kit stylesheet at /kit/kit.css with no token", async () => {
    const res = await get(`${await server.origin()}/kit/kit.css`)
    expect(res.status).toBe(200)
    expect(res.headers["content-type"]).toBe("text/css; charset=utf-8")
    expect(res.body).toBe(await readKitCss())
  })

  test("listens on loopback only", async () => {
    const host = new URL(await server.origin()).hostname
    expect(["127.0.0.1", "127.0.0.2"]).toContain(host)
  })

  test("serves the page with the sandbox headers and the Esc script, ignoring the query", async () => {
    const res = await get(`${base}mock.html?view=states`)
    expect(res.status).toBe(200)
    expect(res.headers["content-type"]).toBe("text/html; charset=utf-8")
    expect(res.headers["content-security-policy"]).toBe(previewCsp(["http://127.0.0.1:4517"]))
    expect(res.headers["x-content-type-options"]).toBe("nosniff")
    expect(res.headers["referrer-policy"]).toBe("no-referrer")
    expect(res.headers["cross-origin-resource-policy"]).toBe("same-origin")
    expect(res.headers["cache-control"]).toBe("no-store")
    expect(res.headers["set-cookie"]).toBeUndefined()
    expect(res.body).toContain(ESC_SCRIPT)
    expect(res.body).toContain("<body>hi</body>")
  })

  test("serves a 6 MB page whole", async () => {
    await writeFile(path.join(design, "six.html"), `<html><head></head><body>${"x".repeat(6 * 1024 * 1024)}</body></html>`)
    const res = await get(`${base}six.html`)
    expect(res.status).toBe(200)
    expect(res.body).toContain(ESC_SCRIPT)
    expect(res.body.length).toBeGreaterThan(6 * 1024 * 1024)
  })

  test("serves assets in the folder and its subfolders", async () => {
    const css = await get(`${base}style.css`)
    expect(css.status).toBe(200)
    expect(css.headers["content-type"]).toBe("text/css; charset=utf-8")
    expect(css.body).toBe("body{color:red}")
    expect(css.headers["content-security-policy"]).toContain("sandbox allow-scripts")
    expect((await get(`${base}sub/page.htm`)).status).toBe(200)
    expect((await get(`${base}style.css`, { method: "HEAD" })).body).toBe("")
  })

  test("refuses other hosts, methods, types, folders, unknown tokens and escapes", async () => {
    const origin = new URL(base)
    expect((await get(`${base}mock.html`, { host: `localhost:${origin.port}` })).status).toBe(403)
    expect((await get(`${base}mock.html`, { method: "POST" })).status).toBe(405)
    expect((await get(`${base}tool.exe`)).status).toBe(404)
    expect((await get(`${base}sub`)).status).toBe(404)
    expect((await get(`${base}sub/`)).status).toBe(404)
    expect((await get(`${base}`)).status).toBe(404)
    expect((await get(`${base}..%2F..%2Foutside.html`)).status).toBe(404)
    expect((await get(`${origin.origin}/p/${"B".repeat(22)}/mock.html`)).status).toBe(404)
  })

  test("a page at a repo root can't load parent folders or dotfiles", async () => {
    await writeFile(path.join(dir, "parent.css"), "parent")
    await writeFile(path.join(root, ".env"), "SECRET=1")
    await mkdir(path.join(root, ".git"), { recursive: true })
    await writeFile(path.join(root, ".git", "config.json"), "{}")
    await writeFile(path.join(root, "env.css"), "ok")
    const checked = await checkPreviewPath(path.join(root, "outside.html"), [root])
    if (!checked.ok) throw new Error("expected ok")
    const page = await server.urlFor(tokens.issue(checked.folder), "outside.html")
    const at = page.slice(0, page.length - "outside.html".length)
    expect((await get(page)).status).toBe(200)
    expect((await get(`${at}env.css`)).status).toBe(200)
    expect((await get(`${at}.superpowers/design/style.css`)).status).toBe(404)
    expect((await get(`${at}..%2Fparent.css`)).status).toBe(404)
    expect((await get(`${at}../parent.css`)).status).toBe(404)
    expect((await get(`${at}.env`)).status).toBe(404)
    expect((await get(`${at}.git/config.json`)).status).toBe(404)
    if (await tryLink(path.join(root, ".env"), path.join(root, "env-link.css"), "file")) {
      expect((await get(`${at}env-link.css`)).status).toBe(404)
    }
  })

  test("existing .superpowers/design pages still load their assets", async () => {
    const checked = await checkPreviewPath(path.join(design, "sub", "page.htm"), [root])
    expect(checked).toMatchObject({ ok: true, folder: design })
    expect((await get(`${base}sub/page.htm`)).status).toBe(200)
    expect((await get(`${base}style.css`)).status).toBe(200)
  })

  test("refuses a link that leads out of the folder", async () => {
    const secret = path.join(dir, "secret")
    await mkdir(secret)
    await writeFile(path.join(secret, "s.html"), "<p>secret</p>")
    if (!(await tryLink(secret, path.join(design, "escape"), "junction"))) return
    expect((await get(`${base}escape/s.html`)).status).toBe(404)
  })
})

describe("POST /api/html-preview", () => {
  let app: FastifyInstance

  beforeEach(async () => {
    const store = await openStore(dir)
    const engine = fakeEngine(sampleSnapshot())
    app = buildApp({
      engine,
      store,
      poller: createPoller(engine, store),
      spaceHomes: await openSpaceHomes(dir),
      profile: await openProfile(dir, { readGitConfig: async () => null, userName: () => "ada" }),
      sessionKey: KEY,
      hookToken: "hook-token",
      webRoot: null,
      managed: { root, git: async () => ({ code: 1, stdout: "", stderr: "" }) },
    })
  })
  afterEach(async () => {
    await app.close()
  })

  const preview = (body: unknown, headers = sessionHeaders(KEY)) => app.inject({ method: "POST", url: "/api/html-preview", headers, payload: body as object })

  test("needs the session", async () => {
    expect((await preview({ path: path.join(design, "mock.html") }, pageHeaders())).statusCode).toBe(403)
  })

  test("returns a capability URL, the title and the size", async () => {
    const res = await preview({ path: path.join(design, "sub", "page.htm") })
    expect(res.statusCode).toBe(200)
    const body = res.json() as { token: string; url: string; title: string | null; bytes: number }
    expect(body.title).toBeNull()
    expect(body.bytes).toBe(15)
    expect(body.url).toMatch(new RegExp(`^http://127\\.0\\.0\\.[12]:\\d+/p/${body.token}/sub/page\\.htm$`))
    const page = await get(body.url)
    expect(page.status).toBe(200)
    expect(page.body).toContain("no title")
    const titled = (await preview({ path: path.join(design, "mock.html") })).json() as { title: string; token: string }
    expect(titled.title).toBe("Settings & states")
    expect(titled.token).toBe(body.token)
  })

  test("answers not_allowed and not_found", async () => {
    await mkdir(path.join(root, ".git"), { recursive: true })
    await writeFile(path.join(root, ".git", "x.html"), "<p>x</p>")
    expect((await preview({ path: path.join(root, ".git", "x.html") })).json()).toEqual({ error: "not_allowed" })
    expect((await preview({ path: path.join(design, "gone.html") })).json()).toEqual({ error: "not_found" })
    expect((await preview({})).json()).toEqual({ error: "not_allowed" })
  })

  describe("space links to local pages", () => {
    const putLinks = (urls: string[]) =>
      app.inject({ method: "PUT", url: "/api/spaces/w1/about", headers: sessionHeaders(KEY), payload: { topic: "", links: urls.map((url) => ({ label: "Page", url })) } })

    test("saves a design page under a root as given, and http links as before", async () => {
      const nested = path.join(root, ".claude", "worktrees", "w", ".superpowers", "design", "reports")
      await mkdir(nested, { recursive: true })
      await writeFile(path.join(nested, "a.html"), "<p>a</p>")
      const urls = [path.join(design, "mock.html"), path.join(nested, "a.html"), "https://example.com/x"]
      expect((await putLinks(urls)).statusCode).toBe(204)
      const state = (await app.inject({ method: "GET", url: "/api/state", headers: sessionHeaders(KEY) })).json() as { spaces: { links: { url: string }[] }[] }
      expect(state.spaces[0]?.links.map((link) => link.url)).toEqual(urls)
    })

    test("saves any page the preview opens, such as one at the root or in docs/mockups", async () => {
      const mockups = path.join(root, "docs", "mockups")
      await mkdir(mockups, { recursive: true })
      await writeFile(path.join(mockups, "a.html"), "<p>a</p>")
      const urls = [path.join(root, "outside.html"), path.join(mockups, "a.html")]
      expect((await putLinks(urls)).statusCode).toBe(204)
    })

    test("refuses anything the preview would refuse, and non-page targets", async () => {
      await mkdir(path.join(root, ".git"), { recursive: true })
      await writeFile(path.join(root, ".git", "x.html"), "<p>x</p>")
      const bad = [
        path.join(root, ".git", "x.html"),
        path.join(design, "notes.txt"),
        path.join(design, "gone.html"),
        design,
        path.join(dir, "elsewhere", ".superpowers", "design", "x.html"),
        "\\\\server\\share\\.superpowers\\design\\x.html",
        "javascript:alert(1)",
        `file:///${path.join(root, "outside.html").replaceAll("\\", "/")}`,
      ]
      for (const url of bad) {
        const res = await putLinks([url])
        expect([url, res.statusCode, (res.json() as { error: string }).error]).toEqual([url, 400, "bad_url"])
      }
    })

    test("a saved page that no longer passes is refused again when opened", async () => {
      const file = path.join(design, "later.html")
      await writeFile(file, "<p>x</p>")
      expect((await putLinks([file])).statusCode).toBe(204)
      await rm(file)
      expect((await preview({ path: file })).json()).toEqual({ error: "not_found" })
    })
  })
})

describe("POST /api/html-preview from another device", () => {
  let app: FastifyInstance
  let server: PreviewServer
  let config: DevicePreviewConfig
  let device: boolean

  beforeEach(async () => {
    config = { publicOrigin: null, frameAncestor: null }
    device = true
    const tokens = createPreviewTokens()
    server = createPreviewServer({ tokens, frameAncestors: () => [], devicePreviews: () => config })
    app = Fastify()
    registerHtmlPreviewRoute(app, { server, tokens, roots: () => [root], fromDevice: () => device, devicePreviews: () => config })
  })
  afterEach(async () => {
    await app.close()
    await server.close()
  })

  const preview = (file: string) => app.inject({ method: "POST", url: "/api/html-preview", payload: { path: path.join(design, file) } })

  test("without a public preview origin: a device gets a path on its own listener, the PC a loopback link", async () => {
    const res = await preview("mock.html")
    expect(res.statusCode).toBe(200)
    const body = res.json() as { token: string; url: string }
    expect(body.url).toBe(`/p/${body.token}/mock.html`)
    device = false
    expect((await preview("mock.html")).json().url).toMatch(/^http:\/\/127\.0\.0\.[12]:\d+\/p\//)
  })

  test("with one: the link is on that origin, and the preview listener answers its Host", async () => {
    config = { publicOrigin: "https://pc.example.ts.net:8443", frameAncestor: null }
    const body = (await preview("mock.html")).json() as { token: string; url: string }
    expect(body.url).toBe(`https://pc.example.ts.net:8443/p/${body.token}/mock.html`)
    // A proxy forwards with the public Host; the listener is still on loopback.
    const loopback = `${await server.origin()}/p/${body.token}/mock.html`
    expect((await get(loopback, { host: "pc.example.ts.net:8443" })).status).toBe(200)
    expect((await get(loopback, { host: "evil.example" })).status).toBe(403)
  })
})
