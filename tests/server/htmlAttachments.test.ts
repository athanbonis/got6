import { mkdir, readdir, readFile, rm, symlink, writeFile } from "node:fs/promises"
import path from "node:path"
import type { FastifyInstance } from "fastify"
import { afterEach, beforeEach, describe, expect, test } from "vitest"
import { buildApp } from "../../src/server/http/app.js"
import { checkPreviewPath } from "../../src/server/previews/htmlPreview.js"
import { looksLikeHtml } from "../../src/server/core/imageType.js"
import { createImageStore, type ImageStore } from "../../src/server/messages/images.js"
import { createPoller } from "../../src/server/engine/poller.js"
import { openProfile } from "../../src/server/settings/profile.js"
import { openSpaceHomes } from "../../src/server/spaces/spaceHomes.js"
import { openStore } from "../../src/server/messages/store.js"
import { imageKindOf, isHtmlId, MAX_HTML_BYTES } from "../../src/shared/imageId.js"
import { isHtmlFile, precheck } from "../../web/src/attachments.js"
import { fakeEngine } from "./fakes.js"
import { sessionHeaders } from "./session.js"
import { tempDir } from "./tempDir.js"

const KEY = "session-key-123"
const PAGE = Buffer.from("<!doctype html><title>Design</title><script>alert(1)</script>")
const UPLOAD = { ...sessionHeaders(KEY), "content-type": "application/octet-stream" }

describe("html attachment checks", () => {
  test("ids and the quick check know .html and .htm", () => {
    const id = `${"a".repeat(32)}.html`
    expect(isHtmlId(id)).toBe(true)
    expect(imageKindOf(id)).toBe("html")
    expect(isHtmlId(`${"a".repeat(32)}.htm`)).toBe(false)
    expect(isHtmlId(`../${id}`)).toBe(false)
    expect(isHtmlFile({ type: "", name: "Page.HTM" })).toBe(true)
    expect(isHtmlFile({ type: "text/html", name: "x" })).toBe(true)
    expect(precheck({ type: "text/html", size: 10, name: "a.html" })).toBeNull()
    expect(precheck({ type: "", size: MAX_HTML_BYTES + 1, name: "a.html" })).toBe("too_large")
    expect(precheck({ type: "application/zip", size: 10, name: "a.zip" })).toBe("not_an_image")
  })
  test("only tag-bearing UTF-8 text counts as HTML", () => {
    expect(looksLikeHtml(PAGE)).toBe(true)
    expect(looksLikeHtml(Buffer.from("just words"))).toBe(false)
    expect(looksLikeHtml(Buffer.from([0x3c, 0x61, 0x3e, 0]))).toBe(false)
    expect(looksLikeHtml(Buffer.from([0x3c, 0x61, 0x3e, 0xff]))).toBe(false)
    expect(looksLikeHtml(Buffer.alloc(0))).toBe(false)
  })
})

describe("html attachments", () => {
  let dir: string
  let cwd: string
  let images: ImageStore
  let app: FastifyInstance

  beforeEach(async () => {
    dir = await tempDir("standup-html-")
    cwd = path.join(dir, "work")
    await mkdir(cwd)
    images = createImageStore(path.join(dir, "images"))
    const store = await openStore(dir)
    const engine = fakeEngine()
    const poller = createPoller(engine, store)
    await poller.tick()
    app = buildApp({
      engine,
      store,
      poller,
      spaceHomes: await openSpaceHomes(dir),
      profile: await openProfile(dir, { readGitConfig: async () => "", userName: () => "ada" }),
      sessionKey: KEY,
      hookToken: "hook",
      webRoot: null,
      images,
    })
  })
  afterEach(async () => {
    await app.close()
    await rm(dir, { recursive: true, force: true })
  })

  const upload = (payload: Buffer, url = "/api/images?as=html") => app.inject({ method: "POST", url, headers: UPLOAD, payload })

  test("uploads a page, never serves it back, and the preview accepts its design copy", async () => {
    const res = await upload(PAGE)
    expect(res.statusCode).toBe(201)
    const id: string = res.json().id
    expect(isHtmlId(id)).toBe(true)
    const get = await app.inject({ method: "GET", url: `/api/images/${id}`, headers: sessionHeaders(KEY) })
    expect(get.statusCode).toBe(415)
    expect(get.body).not.toContain("alert")
    const copy = await images.forAgent(id, "w1:p1", cwd)
    expect(copy).toBe(path.join(cwd, ".superpowers", "design", id))
    expect(await readFile(copy ?? "")).toEqual(PAGE)
    // The preview (sandboxed iframe on its own origin) opens it.
    expect((await checkPreviewPath(copy, [cwd])).ok).toBe(true)
  })

  test("refuses non-HTML bytes, a real image as HTML, a huge page and an unknown kind", async () => {
    expect((await upload(Buffer.from("plain words"))).statusCode).toBe(415)
    expect((await upload(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0]))).statusCode).toBe(415)
    expect((await upload(Buffer.concat([Buffer.from("<p>"), Buffer.alloc(MAX_HTML_BYTES)]))).statusCode).toBe(413)
    expect((await upload(PAGE, "/api/images?as=exe")).statusCode).toBe(400)
    // HTML bytes without ?as=html are still not an image.
    expect((await upload(PAGE, "/api/images")).statusCode).toBe(415)
  })

  test("a page over the preview's 5 MB still attaches, up to 25 MB", async () => {
    expect(MAX_HTML_BYTES).toBe(25 * 1024 * 1024)
    const page = Buffer.concat([Buffer.from("<!doctype html><p>"), Buffer.alloc(6 * 1024 * 1024, 32)])
    const res = await upload(page)
    expect(res.statusCode).toBe(201)
    expect(isHtmlId(res.json().id)).toBe(true)
  })

  test("a hostile file name is ignored: the stored and design names are the random id", async () => {
    const hostile = encodeURIComponent("../../../evil.html")
    const res = await app.inject({ method: "POST", url: `/api/images?as=html&name=${hostile}`, headers: { ...UPLOAD, "x-file-name": "..\\..\\evil.html" }, payload: PAGE })
    expect(res.statusCode).toBe(201)
    const id: string = res.json().id
    expect(await readdir(path.join(dir, "images"))).toEqual([id])
    const copy = await images.forAgent(id, "w1:p1", cwd)
    expect(path.dirname(copy ?? "")).toBe(path.join(cwd, ".superpowers", "design"))
    expect(await readdir(dir)).not.toContain("evil.html")
    for (const bad of ["../evil.html", `..\\${id}`, `${id}/..`, `x/${id}`]) {
      expect(await images.forAgent(bad, "w1:p1", cwd)).toBeNull()
      expect(await images.pathOf(bad)).toBeNull()
    }
  })

  test("no design copy without a folder, with a relative one, or through a planted link", async () => {
    const id: string = (await upload(PAGE)).json().id
    expect(await images.forAgent(id, "w1:p1")).toBeNull()
    expect(await images.forAgent(id, "w1:p1", null)).toBeNull()
    expect(await images.forAgent(id, "w1:p1", "work")).toBeNull()
    const elsewhere = path.join(dir, "elsewhere")
    await mkdir(elsewhere)
    await symlink(elsewhere, path.join(cwd, ".superpowers"), "junction")
    expect(await images.forAgent(id, "w1:p1", cwd)).toBeNull()
    expect(await readdir(elsewhere)).toEqual([])
    await writeFile(path.join(dir, "keep"), "x")
  })

  test("a second copy keeps the first", async () => {
    const id: string = (await upload(PAGE)).json().id
    const first = await images.forAgent(id, "w1:p1", cwd)
    expect(await images.forAgent(id, "w1:p1", cwd)).toBe(first)
  })
})
