import { ACCESS_TEXT, type AccessError } from "./access.js"
import { MAX_ATTACHMENT_BYTES, MAX_IMAGES_PER_MESSAGE, type FileKind } from "../../src/shared/imageId.js"

// One image or file (HTML, PDF, text: no preview, so it is empty) in the composer, from pick or paste until the message is sent.
// size is the file's bytes, for its chip.
export type Attachment =
  | { key: string; name: string; preview: string; size: number; status: "uploading" }
  | { key: string; name: string; preview: string; size: number; status: "ready"; id: string }
  | { key: string; name: string; preview: string; size: number; status: "failed"; error: string }

export type UploadError = "not_an_image" | "too_large" | "network" | AccessError | "failed"

// One plain line that names the limit.
export function tooLargeText(limit: number = MAX_ATTACHMENT_BYTES): string {
  return `Too big: files can be up to ${Math.round(limit / (1024 * 1024))} MB.`
}

export const UPLOAD_ERRORS: Record<UploadError, string> = {
  not_an_image: "Not a picture (PNG, JPEG, GIF, WebP), HTML, PDF or text file (.txt, .md, .json, .csv), or the file is not what its name says.",
  too_large: tooLargeText(),
  network: "Could not reach Got6.",
  ...ACCESS_TEXT,
  failed: "Upload failed.",
}

const ACCEPTED_TYPES: readonly string[] = ["image/png", "image/jpeg", "image/gif", "image/webp"]
const FILE_TYPES: Record<string, FileKind> = { "text/html": "html", "application/pdf": "pdf", "text/plain": "txt", "text/markdown": "md", "application/json": "json", "text/csv": "csv" }
const FILE_EXTENSIONS: Record<string, FileKind> = { html: "html", htm: "html", pdf: "pdf", txt: "txt", md: "md", markdown: "md", json: "json", csv: "csv" }
export const ACCEPT_ATTRIBUTE = [...ACCEPTED_TYPES, ...Object.keys(FILE_TYPES), ".html", ".htm", ".pdf", ".txt", ".md", ".json", ".csv"].join(",")

// The file kind to ask the server for, by name first (browsers often leave the type empty or odd, e.g. a .csv as Excel's), then by type.
// null for a picture or anything else; the server checks the bytes against it.
export function fileKindFor(file: { type: string; name?: string }): FileKind | null {
  const extension = /\.([a-z0-9]+)$/i.exec(file.name ?? "")?.[1]?.toLowerCase()
  if (extension !== undefined && FILE_EXTENSIONS[extension] !== undefined) return FILE_EXTENSIONS[extension]
  return FILE_TYPES[file.type] ?? null
}

// An HTML page by its name or declared type.
export function isHtmlFile(file: { type: string; name?: string }): boolean {
  return fileKindFor(file) === "html"
}

// A quick check before uploading; the server decides by the file's bytes.
export function precheck(file: { type: string; size: number; name?: string }): UploadError | null {
  if (fileKindFor(file) === null && !ACCEPTED_TYPES.includes(file.type)) return "not_an_image"
  if (file.size > MAX_ATTACHMENT_BYTES) return "too_large"
  return null
}

// "2.3 MB", "640 KB", "12 B": one decimal above 1 MB, none below.
export function formatSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return ""
  if (bytes < 1024) return `${Math.round(bytes)} B`
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

// A long name cut in the middle so the end (its extension) stays: "quarterly-plan…final.pdf". max counts characters.
export function middleTruncate(name: string, max = 28): string {
  const chars = [...name]
  if (chars.length <= max || max < 5) return name
  const dot = name.lastIndexOf(".")
  const tail = dot > 0 && [...name.slice(dot)].length <= 8 ? [...name.slice(dot)].length + 3 : Math.floor((max - 1) / 2)
  const end = Math.min(tail, max - 2)
  return `${chars.slice(0, max - 1 - end).join("")}…${chars.slice(chars.length - end).join("")}`
}

// One line for a file's chip: "canvas.pdf · 3.2 MB"; the kind alone when the name is not known (older messages).
export function fileChipText(kind: FileKind, file: { name: string; size: number } | undefined): string {
  return file === undefined ? FILE_LABELS[kind] : `${middleTruncate(file.name)} · ${formatSize(file.size)}`
}

// Names of the files attached in this tab, by id, so the send can carry them and a bubble can show them before the server's copy arrives.
const known = new Map<string, { name: string; size: number }>()
export function rememberFile(id: string, name: string, size: number): void {
  known.set(id, { name, size })
}
export function knownFile(id: string): { name: string; size: number } | undefined {
  return known.get(id)
}

export const FILE_LABELS: Record<FileKind, string> = { html: "HTML file", pdf: "PDF", txt: "Text file", md: "Markdown file", json: "JSON file", csv: "CSV file" }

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
  return list.map((item) => (item.key === key ? { key, name: item.name, preview: item.preview, size: item.size, status: "ready", id } : item))
}

export function markFailed(list: readonly Attachment[], key: string, error: string): Attachment[] {
  return list.map((item) => (item.key === key ? { key, name: item.name, preview: item.preview, size: item.size, status: "failed", error } : item))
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
  uploading: "Wait for the files to finish uploading.",
  failed: "Remove the file that failed to upload first.",
}

export function capText(): string {
  return `Up to ${MAX_IMAGES_PER_MESSAGE} files per message.`
}
