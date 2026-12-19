import { expect, test } from "vitest"
import { cleanFileName, parseAttachedFiles } from "../../src/shared/attachedFiles.js"
import { isMessage } from "../../src/shared/guards.js"
import { MAX_ATTACHMENT_BYTES } from "../../src/shared/imageId.js"

const PDF = `${"a".repeat(32)}.pdf`
const PNG = `${"b".repeat(32)}.png`
const TXT = `${"c".repeat(32)}.txt`

test("a name is only a plain base name", () => {
  expect(cleanFileName("canvas.pdf")).toBe("canvas.pdf")
  expect(cleanFileName("../../etc/passwd")).toBe("passwd")
  expect(cleanFileName("C:\\Users\\me\\plan.pdf")).toBe("plan.pdf")
  expect(cleanFileName("a\u0000b\n.txt")).toBe("ab.txt")
  expect(cleanFileName("..")).toBeNull()
  expect(cleanFileName("   ")).toBeNull()
  expect(cleanFileName("dir/")).toBeNull()
  expect(cleanFileName(7)).toBeNull()
  const long = cleanFileName(`${"x".repeat(500)}.pdf`) ?? ""
  expect(long.length).toBe(200)
  expect(long.endsWith(".pdf")).toBe(true)
})

test("files must be file ids among the images, with a whole size up to the cap", () => {
  const images = [PNG, PDF, TXT]
  expect(parseAttachedFiles(undefined, images)).toEqual([])
  expect(parseAttachedFiles([{ id: PDF, name: "../x/canvas.pdf", size: 5 }], images)).toEqual([{ id: PDF, name: "canvas.pdf", size: 5 }])
  expect(parseAttachedFiles([{ id: PDF, name: "a.pdf", size: MAX_ATTACHMENT_BYTES + 1 }], images)).toBeNull()
  expect(parseAttachedFiles([{ id: PDF, name: "a.pdf", size: -1 }], images)).toBeNull()
  expect(parseAttachedFiles([{ id: PDF, name: "a.pdf", size: 1.5 }], images)).toBeNull()
  expect(parseAttachedFiles([{ id: PDF, name: "..", size: 1 }], images)).toBeNull()
  expect(parseAttachedFiles([{ id: PNG, name: "a.png", size: 1 }], images)).toBeNull()
  expect(parseAttachedFiles([{ id: PDF, name: "a.pdf", size: 1 }], [PNG])).toBeNull()
  expect(parseAttachedFiles([{ id: PDF, name: "a.pdf", size: 1 }], undefined)).toBeNull()
  expect(parseAttachedFiles([{ id: PDF, name: "a.pdf", size: 1 }, { id: PDF, name: "b.pdf", size: 1 }], images)).toBeNull()
  expect(parseAttachedFiles("x", images)).toBeNull()
  expect(parseAttachedFiles([null], images)).toBeNull()
})

test("a stored prompt with files is a message; with bad files it is not", () => {
  const base = { kind: "prompt", id: "m", workspaceId: "w", paneId: "p", agentName: "a", agentType: "claude", at: "t", text: "hi", queued: false, images: [PDF] }
  expect(isMessage({ ...base, files: [{ id: PDF, name: "a.pdf", size: 3 }] })).toBe(true)
  expect(isMessage(base)).toBe(true)
  expect(isMessage({ ...base, files: [{ id: PNG, name: "a.png", size: 3 }] })).toBe(false)
})
