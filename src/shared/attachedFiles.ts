import { isFileId, MAX_ATTACHMENT_BYTES, MAX_IMAGES_PER_MESSAGE } from "./imageId.js"

// What a sent message remembers about an attached file (HTML, PDF, text), for its chip. Display only:
// the agent always gets the random-id path, never this name.
export type AttachedFile = { id: string; name: string; size: number }

export const MAX_FILE_NAME = 200

// A plain base name: no folders (either separator), no control characters, trimmed, at most 200 characters with the
// extension kept. null when nothing is left.
export function cleanFileName(value: unknown): string | null {
  if (typeof value !== "string") return null
  const base = value.split(/[\\/]/).pop() ?? ""
  const plain = base.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g, "").trim()
  if (plain === "" || plain === "." || plain === "..") return null
  if (plain.length <= MAX_FILE_NAME) return plain
  const dot = plain.lastIndexOf(".")
  const extension = dot > 0 && plain.length - dot <= 12 ? plain.slice(dot) : ""
  return plain.slice(0, MAX_FILE_NAME - extension.length) + extension
}

// A message's files: each id must be a file id among the message's images (no picture, no repeat), the name is cleaned and
// the size a whole number up to the cap. undefined is none; null when anything is off.
export function parseAttachedFiles(value: unknown, images: readonly string[] | undefined): AttachedFile[] | null {
  if (value === undefined) return []
  if (!Array.isArray(value) || value.length > MAX_IMAGES_PER_MESSAGE) return null
  const files: AttachedFile[] = []
  for (const item of value) {
    if (typeof item !== "object" || item === null) return null
    const { id, name, size } = item as Record<string, unknown>
    const clean = cleanFileName(name)
    if (!isFileId(id) || images === undefined || !images.includes(id) || files.some((file) => file.id === id)) return null
    if (clean === null || typeof size !== "number" || !Number.isInteger(size) || size < 0 || size > MAX_ATTACHMENT_BYTES) return null
    files.push({ id, name: clean, size })
  }
  return files
}
