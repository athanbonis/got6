import { expect, test } from "vitest"
import { ACCEPT_ATTRIBUTE, attachmentBlock, fileChipText, fileKindFor, formatSize, knownFile, middleTruncate, rememberFile, markFailed, markReady, pastedImages, precheck, readyIds, roomFor, tooLargeText, UPLOAD_ERRORS, without, type Attachment } from "../../web/src/attachments.js"
import { sendErrorFrom, uploadErrorFrom } from "../../web/src/api.js"
import { imageSourceFor } from "../../web/src/imageUrls.js"

const ID_A = `${"a".repeat(32)}.png`
const uploading = (key: string): Attachment => ({ key, name: `${key}.png`, preview: `blob:${key}`, size: 1, status: "uploading" })

test("only the four image types up to 25 MB pass the quick check", () => {
  expect(precheck({ type: "image/png", size: 1000 })).toBeNull()
  expect(precheck({ type: "image/webp", size: 25 * 1024 * 1024 })).toBeNull()
  expect(precheck({ type: "image/svg+xml", size: 10 })).toBe("not_an_image")
  expect(precheck({ type: "", size: 10 })).toBe("not_an_image")
  expect(precheck({ type: "image/jpeg", size: 25 * 1024 * 1024 + 1 })).toBe("too_large")
})

test("HTML pages over the old 5 MB pass; the same 25 MB cap holds", () => {
  expect(precheck({ type: "text/html", size: 1_200_000, name: "canvas.html" })).toBeNull()
  expect(precheck({ type: "", size: 12 * 1024 * 1024, name: "canvas.html" })).toBeNull()
  expect(precheck({ type: "", size: 25 * 1024 * 1024 + 1, name: "canvas.html" })).toBe("too_large")
})

test("the too-large error is one plain line that names the limit", () => {
  expect(UPLOAD_ERRORS.too_large).toBe("Too big: files can be up to 25 MB.")
  expect(tooLargeText(10 * 1024 * 1024)).toBe("Too big: files can be up to 10 MB.")
})

test("at most five images", () => {
  expect(roomFor([], 7)).toBe(5)
  expect(roomFor([uploading("a"), uploading("b"), uploading("c")], 4)).toBe(2)
  expect(roomFor(["a", "b", "c", "d", "e"].map(uploading), 1)).toBe(0)
})

test("sending waits for uploads and refuses while one failed", () => {
  let list = [uploading("a"), uploading("b")]
  expect(attachmentBlock(list)).toBe("uploading")
  list = markReady(list, "a", ID_A)
  list = markFailed(list, "b", "Upload failed.")
  expect(attachmentBlock(list)).toBe("failed")
  expect(readyIds(list)).toEqual([ID_A])
  list = without(list, ["b"])
  expect(attachmentBlock(list)).toBeNull()
  expect(attachmentBlock([])).toBeNull()
})

test("a result for a removed image changes nothing", () => {
  const list = [uploading("a")]
  expect(markReady(list, "gone", ID_A)).toEqual(list)
})

test("a paste with text stays text; an image-only paste attaches the images", () => {
  const png = { type: "image/png" }
  const doc = { type: "application/pdf" }
  expect(pastedImages(["Files"], [png, doc])).toEqual([png])
  expect(pastedImages(["text/plain", "Files"], [png])).toEqual([])
  expect(pastedImages(["text/plain"], [])).toEqual([])
})

test("upload and send errors map to what the owner reads", () => {
  expect(uploadErrorFrom(413)).toBe("too_large")
  expect(uploadErrorFrom(415)).toBe("not_an_image")
  expect(uploadErrorFrom(403)).toBe("signed_out")
  expect(uploadErrorFrom(500)).toBe("failed")
  expect(sendErrorFrom(400, { error: "image_missing" })).toBe("image_missing")
  expect(sendErrorFrom(422, { error: "images_unsupported" })).toBe("images_unsupported")
})

test("a missing image shows as expired, other failures retry", () => {
  expect(imageSourceFor(404)).toBe("expired")
  expect(imageSourceFor(500)).toBeNull()
})

test("the file kind is decided by name first, then by type; pictures have none", () => {
  expect(fileKindFor({ type: "", name: "Report.PDF" })).toBe("pdf")
  expect(fileKindFor({ type: "application/vnd.ms-excel", name: "data.csv" })).toBe("csv")
  expect(fileKindFor({ type: "text/plain", name: "notes.md" })).toBe("md")
  expect(fileKindFor({ type: "application/json", name: "blob" })).toBe("json")
  expect(fileKindFor({ type: "", name: "a.txt" })).toBe("txt")
  expect(fileKindFor({ type: "", name: "page.htm" })).toBe("html")
  expect(fileKindFor({ type: "image/png", name: "a.png" })).toBeNull()
  expect(fileKindFor({ type: "application/zip", name: "a.zip" })).toBeNull()
})

test("PDF and text files pass the quick check up to 25 MB", () => {
  expect(precheck({ type: "application/pdf", size: 25 * 1024 * 1024, name: "a.pdf" })).toBeNull()
  expect(precheck({ type: "", size: 10, name: "a.csv" })).toBeNull()
  expect(precheck({ type: "text/plain", size: 25 * 1024 * 1024 + 1, name: "a.txt" })).toBe("too_large")
  expect(precheck({ type: "application/zip", size: 10, name: "a.zip" })).toBe("not_an_image")
  expect(ACCEPT_ATTRIBUTE).toContain(".pdf")
  expect(ACCEPT_ATTRIBUTE).toContain(".csv")
})

test("sizes read plainly", () => {
  expect(formatSize(0)).toBe("0 B")
  expect(formatSize(900)).toBe("900 B")
  expect(formatSize(2048)).toBe("2 KB")
  expect(formatSize(2.3 * 1024 * 1024)).toBe("2.3 MB")
  expect(formatSize(25 * 1024 * 1024)).toBe("25.0 MB")
  expect(formatSize(-1)).toBe("")
})

test("a long name is cut in the middle and keeps its extension", () => {
  expect(middleTruncate("canvas.pdf")).toBe("canvas.pdf")
  const cut = middleTruncate("quarterly-planning-review-final-version-3.pdf", 24)
  expect(cut.length).toBe(24)
  expect(cut.endsWith("-3.pdf")).toBe(true)
  expect(cut).toContain("…")
  expect(cut.startsWith("quarterly")).toBe(true)
  const noExtension = middleTruncate("a".repeat(60), 20)
  expect(noExtension.length).toBe(20)
  expect(noExtension).toContain("…")
  expect(middleTruncate("x".repeat(30) + ".markdown-extra-long", 12).length).toBeLessThanOrEqual(12)
})

test("a file chip reads 'name · size', or the kind for an older message", () => {
  expect(fileChipText("pdf", { name: "canvas.pdf", size: 3.2 * 1024 * 1024 })).toBe("canvas.pdf · 3.2 MB")
  expect(fileChipText("csv", { name: "a".repeat(80) + ".csv", size: 2048 })).toMatch(/^a+….*\.csv · 2 KB$/)
  expect(fileChipText("pdf", undefined)).toBe("PDF")
  expect(fileChipText("txt", undefined)).toBe("Text file")
})

test("names kept in this tab are found by id", () => {
  rememberFile("x.pdf", "plan.pdf", 10)
  expect(knownFile("x.pdf")).toEqual({ name: "plan.pdf", size: 10 })
  expect(knownFile("nope")).toBeUndefined()
})
