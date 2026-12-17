import { readFileSync } from "node:fs"
import path from "node:path"
import { expect, test } from "vitest"
import { isRecord } from "../../src/shared/guards.js"
import { PUBLIC_FILES } from "../../src/server/core/publicFiles.js"

const PUBLIC_DIR = path.resolve("web/public")

function pngSize(file: string): { width: number; height: number } {
  const bytes = readFileSync(path.join(PUBLIC_DIR, file))
  expect(bytes.subarray(1, 4).toString("latin1")).toBe("PNG")
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) }
}

test("the manifest makes the app installable", () => {
  const manifest: unknown = JSON.parse(readFileSync(path.join(PUBLIC_DIR, "manifest.webmanifest"), "utf8"))
  expect(isRecord(manifest)).toBe(true)
  if (!isRecord(manifest)) return
  expect(manifest.name).toBe("Got6")
  expect(manifest.start_url).toBe("/")
  expect(manifest.display).toBe("standalone")
  expect(manifest.icons).toEqual([
    { src: "/icon-192.png?v=5", sizes: "192x192", type: "image/png" },
    { src: "/icon-512.png?v=5", sizes: "512x512", type: "image/png" },
    { src: "/favicon.svg?v=5", sizes: "any", type: "image/svg+xml" },
  ])
  expect(pngSize("icon-192.png")).toEqual({ width: 192, height: 192 })
  expect(pngSize("icon-512.png")).toEqual({ width: 512, height: 512 })
})

test("every file the manifest needs is served without the cookie, and only those", () => {
  expect([...PUBLIC_FILES].sort()).toEqual(["apple-touch-icon.png", "favicon-unread.svg", "favicon.svg", "icon-192.png", "icon-512.png", "manifest.webmanifest"])
  for (const file of PUBLIC_FILES) expect(readFileSync(path.join(PUBLIC_DIR, file)).length).toBeGreaterThan(0)
})

test("the iPhone icon is 180 by 180 with no transparency, and linked", () => {
  expect(pngSize("apple-touch-icon.png")).toEqual({ width: 180, height: 180 })
  // Colour type 2: RGB, no alpha.
  expect(readFileSync(path.join(PUBLIC_DIR, "apple-touch-icon.png"))[25]).toBe(2)
  expect(readFileSync(path.resolve("web/index.html"), "utf8")).toContain('<link rel="apple-touch-icon" sizes="180x180" href="/apple-touch-icon.png?v=5" />')
})

test("the page links the manifest", () => {
  expect(readFileSync(path.resolve("web/index.html"), "utf8")).toContain('<link rel="manifest" href="/manifest.webmanifest" />')
})
