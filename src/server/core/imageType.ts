import type { ImageKind, TextKind } from "../../shared/imageId.js"

function hasAt(bytes: Uint8Array, signature: readonly number[], offset = 0): boolean {
  return bytes.length >= offset + signature.length && signature.every((byte, index) => bytes[offset + index] === byte)
}

const ascii = (text: string): number[] => [...text].map((char) => char.charCodeAt(0))

// Decided by the file's own first bytes, never by a declared type or name.
export function sniffImage(bytes: Uint8Array): ImageKind | null {
  if (hasAt(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return "png"
  if (hasAt(bytes, [0xff, 0xd8, 0xff])) return "jpeg"
  if (hasAt(bytes, ascii("GIF87a")) || hasAt(bytes, ascii("GIF89a"))) return "gif"
  if (hasAt(bytes, ascii("RIFF")) && hasAt(bytes, ascii("WEBP"), 8)) return "webp"
  return null
}

const strictUtf8 = new TextDecoder("utf-8", { fatal: true })

// Text that is valid UTF-8, has no NUL and holds at least one tag; the bytes are only ever stored, never run by the app.
export function looksLikeHtml(bytes: Uint8Array): boolean {
  if (bytes.length === 0 || bytes.includes(0)) return false
  try {
    return /<[a-z!/?]/i.test(strictUtf8.decode(bytes))
  } catch {
    return false
  }
}

// A PDF starts with "%PDF-" (a viewer is told the type by us, never by the name).
export function looksLikePdf(bytes: Uint8Array): boolean {
  return hasAt(bytes, ascii("%PDF-"))
}

// Valid strict UTF-8 without NUL; .json must also parse. Empty files are refused. The text is only stored, never run.
export function looksLikeText(bytes: Uint8Array, kind: TextKind): boolean {
  if (bytes.length === 0 || bytes.includes(0)) return false
  let text: string
  try {
    text = strictUtf8.decode(bytes)
  } catch {
    return false
  }
  if (kind !== "json") return true
  try {
    JSON.parse(text)
    return true
  } catch {
    return false
  }
}
