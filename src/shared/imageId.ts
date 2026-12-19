export type ImageKind = "png" | "jpeg" | "gif" | "webp"
// Attached files that are not pictures: an HTML design page (never served back, see imageRoutes.ts), a PDF, or plain text.
export type TextKind = "txt" | "md" | "json" | "csv"
export type FileKind = "html" | "pdf" | TextKind
export type AttachmentKind = ImageKind | FileKind

export const MAX_IMAGES_PER_MESSAGE = 5
// One cap for every attachment. The file stays on disk and the agent gets its path, never the bytes,
// so this only bounds the upload (held in memory once) and the disk; 25 MB covers phone photos and big design exports.
export const MAX_ATTACHMENT_BYTES = 25 * 1024 * 1024
export const MAX_IMAGE_BYTES = MAX_ATTACHMENT_BYTES
// Pages over the preview's 5 MB still attach; the agent reads the file, only the preview refuses it.
export const MAX_HTML_BYTES = MAX_ATTACHMENT_BYTES

const KINDS: readonly AttachmentKind[] = ["png", "jpeg", "gif", "webp", "html", "pdf", "txt", "md", "json", "csv"]
export const IMAGE_EXTENSIONS: Record<AttachmentKind, string> = { png: "png", jpeg: "jpg", gif: "gif", webp: "webp", html: "html", pdf: "pdf", txt: "txt", md: "md", json: "json", csv: "csv" }
export const TEXT_KINDS: readonly TextKind[] = ["txt", "md", "json", "csv"]
export const IMAGE_MIME: Record<ImageKind, string> = { png: "image/png", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp" }

// The id is also the file name: 32 random hex digits and the real extension, nothing else.
const IMAGE_ID = /^[0-9a-f]{32}\.(png|jpg|gif|webp|html|pdf|txt|md|json|csv)$/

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

export function isImageKind(kind: AttachmentKind): kind is ImageKind {
  return kind in IMAGE_MIME
}

export function isTextKind(kind: AttachmentKind): kind is TextKind {
  return (TEXT_KINDS as readonly string[]).includes(kind)
}

// A kind the app can only hand to the agent as a path: anything but a picture.
export function isFileId(value: unknown): value is string {
  const kind = isImageId(value) ? imageKindOf(value) : null
  return kind !== null && !isImageKind(kind)
}

// The kind a client may ask for with ?as=; null for anything else (a picture is decided by its bytes alone).
export function fileKindOf(value: unknown): FileKind | null {
  return typeof value === "string" && KINDS.includes(value as AttachmentKind) && !isImageKind(value as AttachmentKind) ? (value as FileKind) : null
}
