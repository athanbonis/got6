import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import Fastify, { type FastifyInstance } from "fastify"
import { afterEach, beforeEach, describe, expect, test } from "vitest"
import { buildApp } from "../../src/server/http/app.js"
import { FULL_DENIED_ROUTES } from "../../src/server/http/sessionGate.js"
import { deviceAccess } from "../../src/server/phone/deviceGate.js"
import { isFullRoute } from "../../src/server/phone/fullAccess.js"
import { MAX_IMAGE_BYTES } from "../../src/shared/imageId.js"
import type { DevicePreviewConfig } from "../../src/server/previews/devicePreviews.js"
import { checkLocalImagePath } from "../../src/server/previews/localImage.js"
import { registerLocalImageRoute } from "../../src/server/previews/localImageRoutes.js"
import { createPoller } from "../../src/server/engine/poller.js"
import { openProfile } from "../../src/server/settings/profile.js"
import { openSpaceHomes } from "../../src/server/spaces/spaceHomes.js"
import { openStore } from "../../src/server/messages/store.js"
import { fakeEngine, sampleSnapshot } from "./fakes.js"
import { pageHeaders, sessionHeaders } from "./session.js"

const KEY = "session-key-123"
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(24, 1)])
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(24, 2)])
const GIF = Buffer.concat([Buffer.from("GIF89a"), Buffer.alloc(24, 3)])
const WEBP = Buffer.concat([Buffer.from("RIFF"), Buffer.alloc(4), Buffer.from("WEBP"), Buffer.alloc(24, 4)])

let dir: string
let root: string
let design: string
let secret: string

beforeEach(async () => {
  dir = await realpath(await mkdtemp(path.join(os.tmpdir(), "got6-localimg-")))
  root = path.join(dir, "root")
  design = path.join(root, ".superpowers", "design")
  secret = path.join(dir, "secret")
  await mkdir(path.join(design, "sub", ".hidden"), { recursive: true })
  await mkdir(path.join(root, "shots", ".cache"), { recursive: true })
  await mkdir(secret)
  await writeFile(path.join(design, "a.png"), PNG)
  await writeFile(path.join(design, "sub", ".hidden", "b.png"), PNG)
  await writeFile(path.join(design, "sub", ".dot.png"), PNG)
  await writeFile(path.join(root, "shots", "p.png"), PNG)
  await writeFile(path.join(root, "shots", "q.JPG"), JPEG)
  await writeFile(path.join(root, "shots", "g.gif"), GIF)
  await writeFile(path.join(root, "shots", "w.webp"), WEBP)
  await writeFile(path.join(root, "shots", ".dot.png"), PNG)
  await writeFile(path.join(root, "shots", ".cache", "c.png"), PNG)
  await writeFile(path.join(root, "shots", "logo.svg"), "<svg xmlns='http://www.w3.org/2000/svg'/>")
  await writeFile(path.join(root, "shots", "page.png"), "<!doctype html><script>alert(1)</script>")
  await writeFile(path.join(root, "shots", "vector.png"), "<svg xmlns='http://www.w3.org/2000/svg'/>")
  await writeFile(path.join(root, "shots", "notes.txt"), "x")
  await writeFile(path.join(root, "shots", "empty.png"), "")
  await writeFile(path.join(secret, "s.png"), PNG)
  await writeFile(path.join(dir, "outside.png"), PNG)
})
afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

async function tryLink(target: string, link: string, type: "junction" | "file"): Promise<boolean> {
  try {
    await symlink(target, link, type)
    return true
  } catch {
    // Windows without the right to make links.
    return false
  }
}

describe("POST /api/local-image", () => {
  let app: FastifyInstance
  let device: boolean
  let config: DevicePreviewConfig

  beforeEach(async () => {
    device = false
    config = { publicOrigin: null, frameAncestor: null }
    app = Fastify()
    registerLocalImageRoute(app, { roots: () => [root], fromDevice: () => device, devicePreviews: () => config })
  })
  afterEach(async () => {
    await app.close()
  })

  const ask = (file: unknown) => app.inject({ method: "POST", url: "/api/local-image", payload: { path: file } })

  test("answers the bytes of an image in a space folder, with its sniffed type", async () => {
    const png = await ask(path.join(root, "shots", "p.png"))
    expect(png.statusCode).toBe(200)
    expect(png.headers["content-type"]).toBe("image/png")
    expect(png.headers["x-content-type-options"]).toBe("nosniff")
    expect(png.headers["cache-control"]).toBe("no-store")
    expect(png.rawPayload.equals(PNG)).toBe(true)
    // The extension may be in capitals; the type comes from the bytes.
    expect((await ask(path.join(root, "shots", "q.JPG"))).headers["content-type"]).toBe("image/jpeg")
    expect((await ask(path.join(root, "shots", "g.gif"))).headers["content-type"]).toBe("image/gif")
    expect((await ask(path.join(root, "shots", "w.webp"))).headers["content-type"]).toBe("image/webp")
  })

  test("allows an image in an agent folder and in .superpowers/design", async () => {
    const agent = path.join(dir, "agent")
    await mkdir(agent)
    await writeFile(path.join(agent, "x.png"), PNG)
    const other = Fastify()
    registerLocalImageRoute(other, { roots: () => [root, agent] })
    expect((await other.inject({ method: "POST", url: "/api/local-image", payload: { path: path.join(agent, "x.png") } })).statusCode).toBe(200)
    await other.close()
    expect((await ask(path.join(design, "a.png"))).statusCode).toBe(200)
  })

  test("a path outside the folders is refused, and says the same whether or not the file exists", async () => {
    const real = await ask(path.join(dir, "outside.png"))
    const missing = await ask(path.join(dir, "nothing-here.png"))
    const deepMissing = await ask(path.join(dir, "no", "such", "folder", "x.png"))
    for (const res of [real, missing, deepMissing]) {
      expect(res.statusCode).toBe(403)
      expect(res.json()).toEqual({ error: "not_allowed" })
    }
  })

  test("a missing file inside the folders is 404", async () => {
    const res = await ask(path.join(root, "shots", "gone.png"))
    expect(res.statusCode).toBe(404)
    expect(res.json()).toEqual({ error: "not_found" })
  })

  test("refuses dotfiles and dot folders, also below a design folder", async () => {
    for (const parts of [["shots", ".dot.png"], ["shots", ".cache", "c.png"], [".superpowers", "design", "sub", ".hidden", "b.png"], [".superpowers", "design", "sub", ".dot.png"]]) {
      expect((await ask(path.join(root, ...parts))).statusCode, parts.join("/")).toBe(403)
    }
    // A missing one gets the same answer.
    expect((await ask(path.join(design, "sub", ".gone.png"))).statusCode).toBe(403)
    // The design folder itself stays allowed.
    expect((await ask(path.join(design, "a.png"))).statusCode).toBe(200)
  })

  test("refuses svg, other extensions and names that are not an image", async () => {
    for (const name of ["logo.svg", "notes.txt"]) expect((await ask(path.join(root, "shots", name))).statusCode, name).toBe(403)
    expect((await ask("p.png")).statusCode).toBe(403)
    expect((await ask(42)).statusCode).toBe(403)
    expect((await ask(undefined)).statusCode).toBe(403)
    expect((await ask(path.join(root, "shots"))).statusCode).toBe(403)
  })

  test("html or svg bytes named .png, and an empty file, are 415", async () => {
    for (const name of ["page.png", "vector.png", "empty.png"]) {
      const res = await ask(path.join(root, "shots", name))
      expect(res.statusCode, name).toBe(415)
      expect(res.json()).toEqual({ error: "not_image" })
    }
  })

  test("refuses a file over 10 MB, with its size", async () => {
    await writeFile(path.join(root, "shots", "big.png"), Buffer.concat([PNG, Buffer.alloc(MAX_IMAGE_BYTES)]))
    const res = await ask(path.join(root, "shots", "big.png"))
    expect(res.statusCode).toBe(413)
    expect(res.json()).toEqual({ error: "too_large", bytes: PNG.length + MAX_IMAGE_BYTES })
    await writeFile(path.join(root, "shots", "edge.png"), Buffer.concat([PNG, Buffer.alloc(MAX_IMAGE_BYTES - PNG.length)]))
    expect((await ask(path.join(root, "shots", "edge.png"))).statusCode).toBe(200)
  })

  test("refuses UNC and device paths", async () => {
    for (const bad of ["\\\\server\\share\\a.png", "\\\\?\\C:\\x\\a.png", "//server/share/a.png"]) expect((await ask(bad)).statusCode, bad).toBe(403)
  })

  test("refuses a symlinked file or folder that leads out", async () => {
    const fileLink = path.join(root, "shots", "link.png")
    if (await tryLink(path.join(secret, "s.png"), fileLink, "file")) expect((await ask(fileLink)).statusCode).toBe(403)
    const folderLink = path.join(root, "shots", "escape")
    if (await tryLink(secret, folderLink, "junction")) expect((await ask(path.join(folderLink, "s.png"))).statusCode).toBe(403)
    const designLink = path.join(design, "escape")
    if (await tryLink(secret, designLink, "junction")) expect((await ask(path.join(designLink, "s.png"))).statusCode).toBe(403)
  })

  test("a link whose target is not an image name is refused too", async () => {
    await writeFile(path.join(secret, "key.txt"), "x")
    const link = path.join(root, "shots", "fake.png")
    if (await tryLink(path.join(secret, "key.txt"), link, "file")) expect((await ask(link)).statusCode).toBe(403)
  })

  test("a device gets 409 on_pc without a public preview origin, before any file is looked at", async () => {
    device = true
    for (const file of [path.join(root, "shots", "p.png"), path.join(root, "shots", "gone.png"), path.join(dir, "outside.png")]) {
      const res = await ask(file)
      expect(res.statusCode).toBe(409)
      expect(res.json()).toEqual({ error: "on_pc" })
    }
  })

  test("a device gets the image once a public preview origin is set, under the same checks", async () => {
    device = true
    config = { publicOrigin: "https://pc.example.ts.net:8443", frameAncestor: null }
    expect((await ask(path.join(root, "shots", "p.png"))).statusCode).toBe(200)
    expect((await ask(path.join(dir, "outside.png"))).statusCode).toBe(403)
    expect((await ask(path.join(root, "shots", ".dot.png"))).statusCode).toBe(403)
  })
})

describe("who may call it", () => {
  test("a Full access device may, a Lead-only device may not", () => {
    expect(isFullRoute("POST", "/api/local-image")).toBe(true)
    expect(isFullRoute("GET", "/api/local-image")).toBe(false)
    // "full": the Lead-only allowlist does not hold it, so a Lead-only device is refused.
    expect(deviceAccess("POST", "/api/local-image", FULL_DENIED_ROUTES)).toBe("full")
  })

  test("needs the session", async () => {
    const store = await openStore(dir)
    const engine = fakeEngine(sampleSnapshot())
    const app = buildApp({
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
    try {
      const target = path.join(root, "shots", "p.png")
      expect((await app.inject({ method: "POST", url: "/api/local-image", headers: pageHeaders(), payload: { path: target } })).statusCode).toBe(403)
      const ok = await app.inject({ method: "POST", url: "/api/local-image", headers: sessionHeaders(KEY), payload: { path: target } })
      expect(ok.statusCode).toBe(200)
      expect(ok.headers["content-type"]).toBe("image/png")
    } finally {
      await app.close()
    }
  })
})

describe("checkLocalImagePath", () => {
  test("the folder it answers is the page folder, and a design folder is the root for its names", async () => {
    expect(await checkLocalImagePath(path.join(design, "a.png"), [root])).toMatchObject({ ok: true, image: { folder: design } })
    expect(await checkLocalImagePath(path.join(root, "shots", "p.png"), [root])).toMatchObject({ ok: true, image: { folder: path.join(root, "shots") } })
  })
})
