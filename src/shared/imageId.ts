export type ImageKind = "png" | "jpeg" | "gif" | "webp"
// An attached HTML design page: kept like an image, but never served back to the app (see imageRoutes.ts).
export type AttachmentKind = ImageKind | "html"

export const MAX_IMAGES_PER_MESSAGE = 5
// One cap for every attachment. The file stays on disk and the agent gets its path, never the bytes,
// so this only bounds the upload (held in memory once) and the disk; 25 MB covers phone photos and big design exports.
export const MAX_ATTACHMENT_BYTES = 25 * 1024 * 1024
export const MAX_IMAGE_BYTES = MAX_ATTACHMENT_BYTES
// Pages over the preview's 5 MB still attach; the agent reads the file, only the preview refuses it.
export const MAX_HTML_BYTES = MAX_ATTACHMENT_BYTES

const KINDS: readonly AttachmentKind[] = ["png", "jpeg", "gif", "webp", "html"]
export const IMAGE_EXTENSIONS: Record<AttachmentKind, string> = { png: "png", jpeg: "jpg", gif: "gif", webp: "webp", html: "html" }
export const IMAGE_MIME: Record<ImageKind, string> = { png: "image/png", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp" }

// The id is also the file name: 32 random hex digits and the real extension, nothing else.
const IMAGE_ID = /^[0-9a-f]{32}\.(png|jpg|gif|webp|html)$/

export function isHtmlId(value: unknown): value is string {
  return isImageId(value) && value.endsWith(".html")
}

export function isImageId(value: unknown): value is string {
  return typeof value === "string" && IMAGE_ID.test(value)
}

export function imageKindOf(id: string): AttachmentKind | null {
  if (!isImageId(id)) return null
  const extension = id.slice(id.lastIndexOf(".") + 1)
  return KINDS.find((kind) => IMAGE_EXTENSIONS[kind] === extension) ?? null
}

// Distinct valid ids, at most the per-message cap; null when anything is off.
export function parseImageIds(value: unknown): string[] | null {
  if (value === undefined) return []
  if (!Array.isArray(value) || value.length > MAX_IMAGES_PER_MESSAGE) return null
  if (!value.every(isImageId)) return null
  return new Set(value).size === value.length ? value : null
}
