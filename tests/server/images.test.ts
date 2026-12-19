import { mkdir, readdir, readFile, rm, symlink, utimes, writeFile } from "node:fs/promises"
import path from "node:path"
import type { FastifyInstance } from "fastify"
import { afterEach, beforeEach, describe, expect, test } from "vitest"
import { buildApp } from "../../src/server/http/app.js"
import { claudeWithImages } from "../../src/server/engine/adapters.js"
import { agentImageFolder, agentImageKey, createImageStore, IMAGE_MAX_AGE_MS, readableImagesFolder, type ImageStore } from "../../src/server/messages/images.js"
import { sniffImage } from "../../src/server/core/imageType.js"
import { createPoller } from "../../src/server/engine/poller.js"
import { openProfile } from "../../src/server/settings/profile.js"
import { openSpaceHomes } from "../../src/server/spaces/spaceHomes.js"
import { openStore, type Store } from "../../src/server/messages/store.js"
import { imageKindOf, isImageId, MAX_IMAGE_BYTES, parseImageIds } from "../../src/shared/imageId.js"
import { isMessage } from "../../src/shared/guards.js"
import { fakeEngine, type FakeEngine } from "./fakes.js"
import { sessionHeaders } from "./session.js"
import { tempDir } from "./tempDir.js"

const KEY = "session-key-123"
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13])
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16])
const GIF = Buffer.from("GIF89a\x01\x00", "latin1")
const WEBP = Buffer.concat([Buffer.from("RIFF"), Buffer.from([0, 0, 0, 0]), Buffer.from("WEBPVP8 ")])
const ID = `${"a".repeat(32)}.png`
const UPLOAD = { ...sessionHeaders(KEY), "content-type": "application/octet-stream" }

describe("sniffImage", () => {
  test("knows the four types by their bytes", () => {
    expect(sniffImage(PNG)).toBe("png")
    expect(sniffImage(JPEG)).toBe("jpeg")
    expect(sniffImage(GIF)).toBe("gif")
    expect(sniffImage(Buffer.from("GIF87a"))).toBe("gif")
    expect(sniffImage(WEBP)).toBe("webp")
  })
  test("refuses anything else, including SVG and truncated headers", () => {
    expect(sniffImage(Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'/>"))).toBeNull()
    expect(sniffImage(Buffer.from("RIFF0000WAVE"))).toBeNull()
    expect(sniffImage(PNG.subarray(0, 4))).toBeNull()
    expect(sniffImage(Buffer.alloc(0))).toBeNull()
  })
})

describe("image ids", () => {
  test("only 32 hex digits and a known extension", () => {
    expect(isImageId(ID)).toBe(true)
    expect(imageKindOf(`${"0".repeat(32)}.jpg`)).toBe("jpeg")
    for (const bad of ["../secret.png", `${"a".repeat(31)}.png`, `${"A".repeat(32)}.png`, `${"a".repeat(32)}.svg`, `${"a".repeat(32)}.png/..`, `..\\${"a".repeat(32)}.png`, "", 5]) {
      expect(isImageId(bad)).toBe(false)
    }
  })
  test("a message takes at most five distinct ids", () => {
    expect(parseImageIds(undefined)).toEqual([])
    expect(parseImageIds([ID])).toEqual([ID])
    expect(parseImageIds([ID, ID])).toBeNull()
    expect(parseImageIds(["x"])).toBeNull()
    expect(parseImageIds(Array.from({ length: 6 }, (_, i) => `${String(i).repeat(32)}.png`))).toBeNull()
  })
  test("a stored prompt with a bad image id does not load", () => {
    const base = { id: "m", workspaceId: "w", paneId: "p", agentName: "a", agentType: "claude", at: "t", kind: "prompt", text: "", queued: false }
    expect(isMessage({ ...base, images: [ID] })).toBe(true)
    expect(isMessage({ ...base, images: ["../x.png"] })).toBe(false)
  })
})

test("Claude gets the text and one plain path per line", () => {
  expect(claudeWithImages("Look at this", ["C:\\data\\images\\a.png", "C:\\data\\images\\b.jpg"])).toBe("Look at this\nC:\\data\\images\\a.png\nC:\\data\\images\\b.jpg")
  expect(claudeWithImages("  ", ["/d/a.png"])).toBe("/d/a.png")
})

describe("image store", () => {
  let dir: string
  let images: ImageStore
  beforeEach(async () => {
    dir = await tempDir("standup-images-")
    images = createImageStore(path.join(dir, "images"))
  })
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true })
  })

  test("saves under a random name with the sniffed extension", async () => {
    const first = await images.save(JPEG)
    const second = await images.save(JPEG)
    if (!first.ok || !second.ok) throw new Error("not saved")
    expect(first.id).toMatch(/^[0-9a-f]{32}\.jpg$/)
    expect(first.id).not.toBe(second.id)
    expect(await images.pathOf(first.id)).toBe(path.join(dir, "images", first.id))
    expect(await images.read(first.id)).toEqual(JPEG)
  })

  test("sweep deletes old images, keeps new ones and never touches other names or links", async () => {
    const old = await images.save(PNG)
    const fresh = await images.save(PNG)
    if (!old.ok || !fresh.ok) throw new Error("not saved")
    const folder = path.join(dir, "images")
    const now = Date.now()
    const longAgo = new Date(now - IMAGE_MAX_AGE_MS - 60_000)
    await utimes(path.join(folder, old.id), longAgo, longAgo)
    await writeFile(path.join(folder, "notes.txt"), "keep")
    await writeFile(path.join(folder, `${"b".repeat(32)}.svg`), "keep")
    await mkdir(path.join(folder, `${"c".repeat(32)}.png`))
    for (const name of ["notes.txt", `${"b".repeat(32)}.svg`]) await utimes(path.join(folder, name), longAgo, longAgo)
    const outside = path.join(dir, "outside.png")
    await writeFile(outside, PNG)
    await utimes(outside, longAgo, longAgo)
    let linked = false
    try {
      await symlink(outside, path.join(folder, `${"d".repeat(32)}.png`), "file")
      linked = true
    } catch {
      // Windows without the symlink privilege; the rest still runs.
    }
    expect(await images.sweep(IMAGE_MAX_AGE_MS, now)).toBe(1)
    const left = await readdir(folder)
    expect(left).not.toContain(old.id)
    expect(left).toContain(fresh.id)
    expect(left).toEqual(expect.arrayContaining(["notes.txt", `${"b".repeat(32)}.svg`, `${"c".repeat(32)}.png`]))
    if (linked) expect(left).toContain(`${"d".repeat(32)}.png`)
    expect(await readdir(dir)).toContain("outside.png")
  })

  test("sweep with no folder yet does nothing", async () => {
    expect(await images.sweep(IMAGE_MAX_AGE_MS)).toBe(0)
  })

  test("an image sent to an agent is copied into that agent's folder only; the old flat file stays", async () => {
    const saved = await images.save(PNG)
    if (!saved.ok) throw new Error("not saved")
    const own = await images.forAgent(saved.id, "w1:p1")
    expect(own).toBe(path.join(dir, "images", "agents", Buffer.from("w1:p1").toString("hex"), saved.id))
    expect(await readFile(own ?? "")).toEqual(PNG)
    // Sending it again keeps the first copy.
    expect(await images.forAgent(saved.id, "w1:p1")).toBe(own)
    expect(await readdir(path.join(dir, "images", "agents"))).toEqual([Buffer.from("w1:p1").toString("hex")])
    expect(await images.pathOf(saved.id)).toBe(path.join(dir, "images", saved.id))
    expect(await images.forAgent(`${"f".repeat(32)}.png`, "w1:p1")).toBeNull()
    expect(await images.forAgent("../x.png", "w1:p1")).toBeNull()
    expect(await images.forAgent(saved.id, "")).toBeNull()
  })

  test("sweep also clears old copies in agents' folders", async () => {
    const saved = await images.save(PNG)
    if (!saved.ok) throw new Error("not saved")
    const own = await images.forAgent(saved.id, "w1:p2")
    const longAgo = new Date(Date.now() - IMAGE_MAX_AGE_MS - 60_000)
    await utimes(own ?? "", longAgo, longAgo)
    expect(await images.sweep(IMAGE_MAX_AGE_MS)).toBe(1)
    expect(await images.pathOf(saved.id)).not.toBeNull()
  })
})

describe("per-agent image folders", () => {
  test("the key is the pane id in lower-case hex: no separators, no '..', never two agents in one folder", () => {
    expect(agentImageKey("w1:p1")).toBe("77313a7031")
    for (const paneId of ["../w1", "..\\w1", "a/b", "C:\\x", "%2e%2e"]) expect(agentImageKey(paneId)).toMatch(/^[0-9a-f]+$/)
    expect(agentImageKey("Ab")).not.toBe(agentImageKey("aB"))
    expect(agentImageKey("")).toBeNull()
    expect(agentImageKey("x".repeat(101))).toBeNull()
  })

  test("the lead may read the whole images folder; any other agent only its own", () => {
    const root = path.join("data", "images")
    expect(readableImagesFolder(root, "lead:1", true)).toBe(root)
    const mine = readableImagesFolder(root, "w1:p1", false)
    expect(mine).toBe(agentImageFolder(root, "w1:p1"))
    expect(mine).toBe(path.join(root, "agents", "77313a7031"))
    expect(readableImagesFolder(root, "w1:p2", false)).not.toBe(mine)
    expect(path.dirname(readableImagesFolder(root, "../../w1:p1", false) ?? "")).toBe(path.join(root, "agents"))
    expect(readableImagesFolder(root, "", false)).toBeNull()
  })
})

describe("image routes", () => {
  let dir: string
  let store: Store
  let engine: FakeEngine
  let app: FastifyInstance

  beforeEach(async () => {
    dir = await tempDir("standup-image-app-")
    store = await openStore(dir)
    engine = fakeEngine()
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
      images: createImageStore(path.join(dir, "images")),
    })
  })
  afterEach(async () => {
    await app.close()
    await rm(dir, { recursive: true, force: true })
  })

  const upload = (payload: Buffer, headers: Record<string, string> = UPLOAD) => app.inject({ method: "POST", url: "/api/images", headers, payload })
  const uploadedId = async (payload: Buffer): Promise<string> => {
    const res = await upload(payload)
    expect(res.statusCode).toBe(201)
    const id: unknown = res.json().id
    if (typeof id !== "string") throw new Error("no id")
    return id
  }
  const savedFiles = async (): Promise<string[]> => readdir(path.join(dir, "images")).catch(() => [])

  test("uploads an image and serves it back by id", async () => {
    const id = await uploadedId(PNG)
    expect(id).toMatch(/^[0-9a-f]{32}\.png$/)
    const res = await app.inject({ method: "GET", url: `/api/images/${id}`, headers: sessionHeaders(KEY) })
    expect(res.statusCode).toBe(200)
    expect(res.headers["content-type"]).toBe("image/png")
    expect(res.headers["x-content-type-options"]).toBe("nosniff")
    expect(res.rawPayload).toEqual(PNG)
  })

  test("refuses a non-image even when it claims to be one", async () => {
    const res = await upload(Buffer.from("<script>alert(1)</script>"), { ...UPLOAD, "content-type": "application/octet-stream", "x-file-name": "cat.png" })
    expect(res.statusCode).toBe(415)
    expect((await app.inject({ method: "POST", url: "/api/images", headers: { ...sessionHeaders(KEY), "content-type": "image/png" }, payload: Buffer.from("not a png") })).statusCode).toBe(415)
    expect((await upload(Buffer.alloc(0))).statusCode).toBe(400)
    expect(await savedFiles()).toEqual([])
  })

  test("takes an image over the old 10 MB and refuses one over 25 MB, naming the limit", async () => {
    expect(MAX_IMAGE_BYTES).toBe(25 * 1024 * 1024)
    expect((await upload(Buffer.concat([PNG, Buffer.alloc(12 * 1024 * 1024)]))).statusCode).toBe(201)
    const res = await upload(Buffer.concat([PNG, Buffer.alloc(MAX_IMAGE_BYTES)]))
    expect(res.statusCode).toBe(413)
    expect(res.json()).toEqual({ error: "too_large", limit: MAX_IMAGE_BYTES })
    expect(await savedFiles()).toHaveLength(1)
  })

  test("upload and fetch need the session, the app header and the same origin", async () => {
    const id = await uploadedId(GIF)
    const dropped = (name: string): Record<string, string> => Object.fromEntries(Object.entries(UPLOAD).filter(([key]) => key !== name))
    const noCookie = dropped("cookie")
    const noHeader = dropped("x-standup")
    for (const headers of [noCookie, noHeader, { ...UPLOAD, cookie: "hc_key=wrong" }, { ...UPLOAD, origin: "http://evil.example" }, { ...UPLOAD, "sec-fetch-site": "cross-site" }, { ...UPLOAD, host: "evil.example" }]) {
      expect((await upload(PNG, headers)).statusCode).toBe(403)
      const { "content-type": _type, ...getHeaders } = headers
      expect((await app.inject({ method: "GET", url: `/api/images/${id}`, headers: getHeaders })).statusCode).toBe(403)
    }
    expect(await savedFiles()).toEqual([id])
  })

  test("fetch by id only: traversal and odd ids never reach the disk", async () => {
    await writeFile(path.join(dir, "secret.png"), PNG)
    await uploadedId(PNG)
    const attempts = [
      "../secret.png",
      "..%2Fsecret.png",
      "..%5Csecret.png",
      "%2e%2e%2fsecret.png",
      `..%2F..%2F${"a".repeat(32)}.png`,
      "messages.jsonl",
      `${"a".repeat(32)}.svg`,
      `${"A".repeat(32)}.png`,
    ]
    for (const attempt of attempts) {
      const res = await app.inject({ method: "GET", url: `/api/images/${attempt}`, headers: sessionHeaders(KEY) })
      expect([400, 404]).toContain(res.statusCode)
      expect(res.rawPayload).not.toEqual(PNG)
    }
    expect((await app.inject({ method: "GET", url: `/api/images/${"f".repeat(32)}.png`, headers: sessionHeaders(KEY) })).statusCode).toBe(404)
  })

  test("a message types the text plus the image paths and stores the ids", async () => {
    const id = await uploadedId(PNG)
    const res = await app.inject({ method: "POST", url: "/api/messages", headers: sessionHeaders(KEY), payload: { paneId: "w1:p1", text: "What is wrong here?", images: [id] } })
    expect(res.statusCode).toBe(200)
    expect(engine.prompts).toHaveLength(1)
    const typed = engine.prompts[0][1]
    // The agent gets its own copy; the uploaded file stays where it was.
    const own = path.join(dir, "images", "agents", Buffer.from("w1:p1").toString("hex"), id)
    expect(typed.startsWith(`What is wrong here?\n${own}\n`)).toBe(true)
    expect(await readFile(own)).toEqual(PNG)
    expect(await readFile(path.join(dir, "images", id))).toEqual(PNG)
    const stored = store.all()[0]
    expect(stored.kind === "prompt" && stored.images).toEqual([id])
    expect(stored.kind === "prompt" && stored.text).toBe("What is wrong here?")
  })

  test("an image alone is a message", async () => {
    const id = await uploadedId(WEBP)
    const res = await app.inject({ method: "POST", url: "/api/messages", headers: sessionHeaders(KEY), payload: { paneId: "w1:p1", text: "", images: [id] } })
    expect(res.statusCode).toBe(200)
    expect(engine.prompts[0][1].startsWith(path.join(dir, "images", "agents", Buffer.from("w1:p1").toString("hex"), id))).toBe(true)
  })

  test("unknown, bad or too many ids send nothing", async () => {
    const id = await uploadedId(PNG)
    const bodies = [
      { images: [`${"e".repeat(32)}.png`] },
      { images: ["../secret.png"] },
      { images: [id, id] },
      { images: Array.from({ length: 6 }, () => id) },
      { images: id },
      { images: [] },
    ]
    for (const extra of bodies) {
      const res = await app.inject({ method: "POST", url: "/api/messages", headers: sessionHeaders(KEY), payload: { paneId: "w1:p1", text: "", ...extra } })
      expect(res.statusCode).toBe(400)
    }
    expect(engine.prompts).toHaveLength(0)
    expect(store.all()).toHaveLength(0)
  })

  test("an agent type with no image support refuses images and types nothing", async () => {
    const id = await uploadedId(PNG)
    const res = await app.inject({ method: "POST", url: "/api/messages", headers: sessionHeaders(KEY), payload: { paneId: "w1:p3", text: "see", images: [id] } })
    expect(res.statusCode).toBe(422)
    expect(engine.prompts).toHaveLength(0)
  })
})
