import { mkdir, readFile, readdir, rm, utimes, writeFile } from "node:fs/promises"
import path from "node:path"
import type { FastifyInstance } from "fastify"
import { afterEach, beforeEach, describe, expect, test } from "vitest"
import { buildApp } from "../../src/server/http/app.js"
import { looksLikePdf, looksLikeText } from "../../src/server/core/imageType.js"
import { createImageStore, type ImageStore } from "../../src/server/messages/images.js"
import { createPoller } from "../../src/server/engine/poller.js"
import { openProfile } from "../../src/server/settings/profile.js"
import { openSpaceHomes } from "../../src/server/spaces/spaceHomes.js"
import { openStore } from "../../src/server/messages/store.js"
import { fileKindOf, imageKindOf, isFileId, isImageId, MAX_ATTACHMENT_BYTES, parseImageIds } from "../../src/shared/imageId.js"
import { fakeEngine } from "./fakes.js"
import { sessionHeaders } from "./session.js"
import { tempDir } from "./tempDir.js"

const KEY = "session-key-123"
const UPLOAD = { ...sessionHeaders(KEY), "content-type": "application/octet-stream" }
const PDF = Buffer.from("%PDF-1.7\n1 0 obj<<>>endobj\n%%EOF")

describe("file kinds and byte checks", () => {
  test("ids keep the real extension and are files, not pictures", () => {
    for (const kind of ["pdf", "txt", "md", "json", "csv"]) {
      const id = `${"a".repeat(32)}.${kind}`
      expect(isImageId(id)).toBe(true)
      expect(imageKindOf(id)).toBe(kind)
      expect(isFileId(id)).toBe(true)
    }
    expect(isFileId(`${"a".repeat(32)}.png`)).toBe(false)
    expect(isImageId(`${"a".repeat(32)}.exe`)).toBe(false)
    expect(parseImageIds([`${"a".repeat(32)}.pdf`])).toEqual([`${"a".repeat(32)}.pdf`])
    expect(fileKindOf("pdf")).toBe("pdf")
    expect(fileKindOf("png")).toBeNull()
    expect(fileKindOf("exe")).toBeNull()
  })
  test("PDF needs its %PDF- start; text needs strict UTF-8 without NUL; json must parse", () => {
    expect(looksLikePdf(PDF)).toBe(true)
    expect(looksLikePdf(Buffer.from("hello"))).toBe(false)
    expect(looksLikeText(Buffer.from("héllo, wörld"), "txt")).toBe(true)
    expect(looksLikeText(Buffer.from([0x61, 0, 0x62]), "txt")).toBe(false)
    expect(looksLikeText(Buffer.from([0x61, 0xff, 0xfe]), "csv")).toBe(false)
    expect(looksLikeText(Buffer.alloc(0), "md")).toBe(false)
    expect(looksLikeText(Buffer.from('{"a":[1,2]}'), "json")).toBe(true)
    expect(looksLikeText(Buffer.from("{nope"), "json")).toBe(false)
    expect(looksLikeText(Buffer.from("{nope"), "md")).toBe(true)
  })
})

describe("pdf and text attachments", () => {
  let dir: string
  let cwd: string
  let images: ImageStore
  let app: FastifyInstance

  beforeEach(async () => {
    dir = await tempDir("standup-files-")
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

  const upload = (payload: Buffer, as: string) => app.inject({ method: "POST", url: `/api/images?as=${as}`, headers: UPLOAD, payload })
  const get = (id: string) => app.inject({ method: "GET", url: `/api/images/${id}`, headers: sessionHeaders(KEY) })

  test("a PDF uploads and is served inline as application/pdf with nosniff", async () => {
    const res = await upload(PDF, "pdf")
    expect(res.statusCode).toBe(201)
    const id: string = res.json().id
    expect(id.endsWith(".pdf")).toBe(true)
    const back = await get(id)
    expect(back.statusCode).toBe(200)
    expect(back.headers["content-type"]).toBe("application/pdf")
    expect(back.headers["content-disposition"]).toBe("inline")
    expect(back.headers["x-content-type-options"]).toBe("nosniff")
    expect(back.headers["cache-control"]).toContain("private")
    expect(Buffer.from(back.rawPayload)).toEqual(PDF)
  })

  test("text kinds come back as plain text, sandboxed, with nosniff", async () => {
    for (const [as, body] of [["txt", "hello"], ["md", "# Title <script>alert(1)</script>"], ["csv", "a,b\n1,2"], ["json", '{"ok":true}']] as const) {
      const res = await upload(Buffer.from(body), as)
      expect(res.statusCode).toBe(201)
      const back = await get(res.json().id)
      expect(back.headers["content-type"]).toBe("text/plain; charset=utf-8")
      expect(back.headers["x-content-type-options"]).toBe("nosniff")
      expect(back.headers["content-security-policy"]).toBe("sandbox; default-src 'none'")
      expect(back.body).toBe(body)
    }
  })

  test("HTML is still never served back", async () => {
    const id: string = (await upload(Buffer.from("<p>hi</p>"), "html")).json().id
    expect((await get(id)).statusCode).toBe(415)
  })

  test("bytes that are not what was asked for are refused with 415", async () => {
    expect((await upload(Buffer.from("not a pdf"), "pdf")).statusCode).toBe(415)
    expect((await upload(Buffer.from([0x61, 0, 0x62]), "txt")).statusCode).toBe(415)
    expect((await upload(Buffer.from([0x61, 0xff]), "md")).statusCode).toBe(415)
    expect((await upload(Buffer.from("{broken"), "json")).statusCode).toBe(415)
    expect((await upload(PDF, "txt")).statusCode).toBe(201)
    expect((await upload(Buffer.from("plain"), "pdf")).statusCode).toBe(415)
    // A picture's bytes are not a PDF, and a PDF without ?as is not a picture.
    expect((await upload(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0]), "pdf")).statusCode).toBe(415)
    expect((await app.inject({ method: "POST", url: "/api/images", headers: UPLOAD, payload: PDF })).statusCode).toBe(415)
    expect((await upload(PDF, "png")).statusCode).toBe(400)
    expect((await upload(PDF, "exe")).statusCode).toBe(400)
    expect(await readdir(path.join(dir, "images"))).toHaveLength(1)
  })

  test("25 MB is allowed and one byte more is refused", async () => {
    const ok = Buffer.concat([Buffer.from("%PDF-1.4\n"), Buffer.alloc(MAX_ATTACHMENT_BYTES - 9, 32)])
    expect(ok.length).toBe(MAX_ATTACHMENT_BYTES)
    expect((await upload(ok, "pdf")).statusCode).toBe(201)
    expect((await upload(Buffer.concat([ok, Buffer.from(" ")]), "pdf")).statusCode).toBe(413)
  })

  test("the agent's copy is in its own folder, and the sweep removes old files of these kinds", async () => {
    const id: string = (await upload(PDF, "pdf")).json().id
    const copy = await images.forAgent(id, "w1:p1", cwd)
    expect(copy).not.toBeNull()
    expect(copy).toContain(path.join("images", "agents"))
    expect(path.basename(copy ?? "")).toBe(id)
    expect(await readFile(copy ?? "")).toEqual(PDF)
    expect(await readdir(path.join(cwd))).toEqual([])
    const old = new Date(Date.now() - 40 * 24 * 60 * 60_000)
    await utimes(copy ?? "", old, old)
    await utimes(path.join(dir, "images", id), old, old)
    expect(await images.sweep(30 * 24 * 60 * 60_000)).toBe(2)
    await writeFile(path.join(dir, "keep"), "x")
  })
})
