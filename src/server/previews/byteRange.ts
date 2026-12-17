// The Range header of a media request (iOS Safari plays video only through ranges). One range only.
export type ByteRange = { start: number; end: number } | "unsatisfiable" | null

// null: no usable header, send the whole file. "unsatisfiable": answer 416.
export function parseByteRange(header: string | undefined, size: number): ByteRange {
  if (header === undefined) return null
  const match = /^bytes=(\d*)-(\d*)$/.exec(header.trim())
  if (match === null) return null
  const [, first, last] = match
  if (first === "" && last === "") return null
  if (first === "") {
    // The last N bytes.
    const count = Number(last)
    if (count === 0 || size === 0) return "unsatisfiable"
    return { start: Math.max(0, size - count), end: size - 1 }
  }
  const start = Number(first)
  if (start >= size) return "unsatisfiable"
  const end = last === "" ? size - 1 : Math.min(Number(last), size - 1)
  return end < start ? null : { start, end }
}
