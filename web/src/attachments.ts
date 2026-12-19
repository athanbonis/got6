import { ACCESS_TEXT, type AccessError } from "./access.js"
import { MAX_ATTACHMENT_BYTES, MAX_HTML_BYTES, MAX_IMAGE_BYTES, MAX_IMAGES_PER_MESSAGE } from "../../src/shared/imageId.js"

// One image or HTML page in the composer (an HTML page has no preview: it is empty), from pick or paste until the message is sent.
export type Attachment =
  | { key: string; name: string; preview: string; status: "uploading" }
  | { key: string; name: string; preview: string; status: "ready"; id: string }
  | { key: string; name: string; preview: string; status: "failed"; error: string }

export type UploadError = "not_an_image" | "too_large" | "network" | AccessError | "failed"

// One plain line that names the limit.
export function tooLargeText(limit: number = MAX_ATTACHMENT_BYTES): string {
  return `Too big: files can be up to ${Math.round(limit / (1024 * 1024))} MB.`
}

export const UPLOAD_ERRORS: Record<UploadError, string> = {
  not_an_image: "Not a PNG, JPEG, GIF or WebP image, or an HTML file.",
  too_large: tooLargeText(),
  network: "Could not reach Got6.",
  ...ACCESS_TEXT,
  failed: "Upload failed.",
}

const ACCEPTED_TYPES: readonly string[] = ["image/png", "image/jpeg", "image/gif", "image/webp"]
export const ACCEPT_ATTRIBUTE = [...ACCEPTED_TYPES, "text/html", ".html", ".htm"].join(",")

// An HTML page by its name or declared type (the browser often leaves the type empty).
export function isHtmlFile(file: { type: string; name?: string }): boolean {
  return file.type === "text/html" || /\.html?$/i.test(file.name ?? "")
}

// A quick check before uploading; the server decides by the file's bytes.
export function precheck(file: { type: string; size: number; name?: string }): UploadError | null {
  if (isHtmlFile(file)) return file.size > MAX_HTML_BYTES ? "too_large" : null
  if (!ACCEPTED_TYPES.includes(file.type)) return "not_an_image"
  if (file.size > MAX_IMAGE_BYTES) return "too_large"
  return null
}

// A paste with text in it stays a text paste; only an image-only clipboard attaches.
export function pastedImages<T extends { type: string }>(types: readonly string[], files: readonly T[]): T[] {
  if (types.includes("text/plain")) return []
  return files.filter((file) => file.type.startsWith("image/"))
}

// How many of the offered files fit under the cap.
export function roomFor(current: readonly Attachment[], offered: number): number {
  return Math.max(0, Math.min(offered, MAX_IMAGES_PER_MESSAGE - current.length))
}

export function markReady(list: readonly Attachment[], key: string, id: string): Attachment[] {
  return list.map((item) => (item.key === key ? { key, name: item.name, preview: item.preview, status: "ready", id } : item))
}

export function markFailed(list: readonly Attachment[], key: string, error: string): Attachment[] {
  return list.map((item) => (item.key === key ? { key, name: item.name, preview: item.preview, status: "failed", error } : item))
}

export function without(list: readonly Attachment[], keys: readonly string[]): Attachment[] {
  return list.filter((item) => !keys.includes(item.key))
}

// Why sending must wait, or null when the images are ready to go.
export function attachmentBlock(list: readonly Attachment[]): "uploading" | "failed" | null {
  if (list.some((item) => item.status === "uploading")) return "uploading"
  if (list.some((item) => item.status === "failed")) return "failed"
  return null
}

export function readyIds(list: readonly Attachment[]): string[] {
  return list.flatMap((item) => (item.status === "ready" ? [item.id] : []))
}

export const BLOCK_TEXT: Record<"uploading" | "failed", string> = {
  uploading: "Wait for the images to finish uploading.",
  failed: "Remove the image that failed to upload first.",
}

export function capText(): string {
  return `Up to ${MAX_IMAGES_PER_MESSAGE} images per message.`
}
