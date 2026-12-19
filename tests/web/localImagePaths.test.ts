import { afterEach, beforeEach, describe, expect, test, vi } from "vitest"
import { findImageLinks } from "../../web/src/localPaths.js"
import { hiddenImageCount, localImageAnswer, localImageLabel, localImagePaths, MAX_LOCAL_IMAGES } from "../../web/src/localImagePaths.js"
import { localImagesFor } from "../../web/src/textCache.js"

const paths = (text: string) => findImageLinks(text).map((link) => link.path)

describe("findImageLinks", () => {
  test("finds png, jpg, jpeg, webp and gif paths in text, code spans and Markdown", () => {
    expect(paths("See /home/ada/proj/shot.png and `/tmp/a/b.JPG`, then C:\\Users\\ada\\x\\c.webp.")).toEqual(["/home/ada/proj/shot.png", "/tmp/a/b.JPG", "C:\\Users\\ada\\x\\c.webp"])
    expect(paths("![mock](/home/ada/proj/m.jpeg) and [anim](</home/ada/my proj/a.gif>)")).toEqual(["/home/ada/proj/m.jpeg", "/home/ada/my proj/a.gif"])
  })

  test("never finds svg, other types or names that only start like one", () => {
    expect(paths("/home/ada/logo.svg /home/ada/a.pngx /home/ada/a.png.bak /home/ada/a.txt /home/ada/dir.png/x")).toEqual([])
  })

  test("only absolute paths under a real folder root, not web addresses or routes", () => {
    expect(paths("https://example.com/home/a.png ./shot.png shot.png /api/state.png")).toEqual([])
  })
})

describe("localImagePaths", () => {
  const link = (path: string) => ({ path })

  test("drops repeats and keeps text order", () => {
    expect(localImagePaths([link("/a.png"), link("/b.png"), link("/a.png")], false)).toEqual(["/a.png", "/b.png"])
  })

  test("at most four", () => {
    const many = Array.from({ length: 9 }, (_, index) => link(`/home/x/${index}.png`))
    expect(localImagePaths(many, false)).toHaveLength(MAX_LOCAL_IMAGES)
    expect(MAX_LOCAL_IMAGES).toBe(4)
    expect(hiddenImageCount(many, false)).toBe(5)
    expect(hiddenImageCount(many.slice(0, 4), false)).toBe(0)
    expect(hiddenImageCount(many, true)).toBe(0)
  })

  test("nothing for the owner's own messages", () => {
    expect(localImagePaths([link("/home/x/a.png")], true)).toEqual([])
    expect(localImagesFor("m-owner", "look /home/x/a.png", true)).toEqual({ paths: [], hidden: 0 })
    expect(localImagesFor("m-reply", "look /home/x/a.png", false)).toEqual({ paths: ["/home/x/a.png"], hidden: 0 })
  })

  test("the file name is the label", () => {
    expect(localImageLabel("/home/ada/proj/shot.png")).toBe("shot.png")
    expect(localImageLabel("C:\\Users\\ada\\shot.png")).toBe("shot.png")
  })
})

describe("localImageAnswer", () => {
  test("shows an image type only", () => {
    expect(localImageAnswer(200, "image/png")).toBe("show")
    expect(localImageAnswer(200, "image/webp; charset=x")).toBe("show")
    expect(localImageAnswer(200, "image/svg+xml")).toBe("none")
    expect(localImageAnswer(200, "text/html")).toBe("none")
    expect(localImageAnswer(200, null)).toBe("none")
  })

  test("refused, too large and not an image are final; missing and failures are tried again", () => {
    for (const status of [403, 413, 415]) expect(localImageAnswer(status, null)).toBe("none")
    for (const status of [404, 500, 502]) expect(localImageAnswer(status, null)).toBe("retry")
  })
})

describe("loadLocalImage", () => {
  const apiFetch = vi.fn()
  beforeEach(() => {
    vi.resetModules()
    apiFetch.mockReset()
    vi.doMock("../../web/src/apiFetch.js", () => ({ apiFetch }))
    vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: () => "blob:fake" }))
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.doUnmock("../../web/src/apiFetch.js")
  })

  const reply = (status: number, type = "image/png") => new Response(status === 200 ? new Uint8Array([1]) : "{}", { status, headers: { "content-type": status === 200 ? type : "application/json" } })

  test("an allowed picture comes back as an object URL and is fetched once", async () => {
    apiFetch.mockResolvedValue(reply(200))
    const { loadLocalImage } = await import("../../web/src/localImageUrls.js")
    expect(await loadLocalImage("/home/x/a.png")).toBe("blob:fake")
    expect(await loadLocalImage("/home/x/a.png")).toBe("blob:fake")
    expect(apiFetch).toHaveBeenCalledTimes(1)
    expect(apiFetch.mock.calls[0][0]).toBe("/api/local-image")
    expect(JSON.parse(apiFetch.mock.calls[0][1].body)).toEqual({ path: "/home/x/a.png" })
  })

  test("a refusal shows nothing and is remembered", async () => {
    apiFetch.mockResolvedValue(reply(403))
    const { loadLocalImage } = await import("../../web/src/localImageUrls.js")
    expect(await loadLocalImage("/home/x/b.png")).toBeNull()
    expect(await loadLocalImage("/home/x/b.png")).toBeNull()
    expect(apiFetch).toHaveBeenCalledTimes(1)
  })

  test("only a 403 marks a picture as outside the allowed folders, for its off chip", async () => {
    apiFetch.mockResolvedValueOnce(reply(403)).mockResolvedValueOnce(reply(413)).mockResolvedValueOnce(reply(404))
    const { isOutside, loadLocalImage } = await import("../../web/src/localImageUrls.js")
    await loadLocalImage("/home/abonis/.cache/x/shot.png")
    await loadLocalImage("/home/x/big.png")
    await loadLocalImage("/home/x/later.png")
    expect(isOutside("/home/abonis/.cache/x/shot.png")).toBe(true)
    expect(isOutside("/home/x/big.png")).toBe(false)
    expect(isOutside("/home/x/later.png")).toBe(false)
  })

  test("missing, server errors and a network failure are not remembered", async () => {
    const { loadLocalImage } = await import("../../web/src/localImageUrls.js")
    apiFetch.mockResolvedValueOnce(reply(404)).mockRejectedValueOnce(new Error("down")).mockResolvedValueOnce(reply(500)).mockResolvedValueOnce(reply(200))
    expect(await loadLocalImage("/home/x/c.png")).toBeNull()
    expect(await loadLocalImage("/home/x/c.png")).toBeNull()
    expect(await loadLocalImage("/home/x/c.png")).toBeNull()
    expect(await loadLocalImage("/home/x/c.png")).toBe("blob:fake")
    expect(apiFetch).toHaveBeenCalledTimes(4)
  })

  test("a 200 that is not an image type shows nothing", async () => {
    apiFetch.mockResolvedValue(reply(200, "text/html"))
    const { loadLocalImage } = await import("../../web/src/localImageUrls.js")
    expect(await loadLocalImage("/home/x/d.png")).toBeNull()
  })
})
