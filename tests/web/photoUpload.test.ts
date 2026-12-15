import { expect, test } from "vitest"
import { MAX_IMAGE_BYTES } from "../../src/shared/imageId.js"
import { ACCEPT_ATTRIBUTE } from "../../web/src/attachments.js"
import { fitInside, needsJpeg } from "../../web/src/photoUpload.js"

test("HEIC and photos over the limit become a JPEG first; the rest goes as it is", () => {
  expect(needsJpeg({ type: "image/heic", size: 10 })).toBe(true)
  expect(needsJpeg({ type: "", size: 10, name: "IMG_0042.HEIC" })).toBe(true)
  expect(needsJpeg({ type: "image/jpeg", size: MAX_IMAGE_BYTES + 1 })).toBe(true)
  expect(needsJpeg({ type: "image/jpeg", size: MAX_IMAGE_BYTES })).toBe(false)
  expect(needsJpeg({ type: "image/gif", size: MAX_IMAGE_BYTES + 1 })).toBe(false)
  expect(needsJpeg({ type: "text/html", size: 10, name: "page.html" })).toBe(false)
})

test("the picker never asks for HEIC, so iOS hands over a JPEG", () => {
  expect(ACCEPT_ATTRIBUTE).toContain("image/jpeg")
  expect(ACCEPT_ATTRIBUTE).not.toMatch(/hei[cf]|image\/\*/)
})

test("a large photo is scaled to fit; a small one keeps its size", () => {
  expect(fitInside(8064, 6048)).toEqual({ width: 4096, height: 3072 })
  expect(fitInside(4032, 3024)).toEqual({ width: 4032, height: 3024 })
})
