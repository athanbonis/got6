const MARKS = /\p{M}/gu
const FINAL_SIGMA = /ς/g
const ASCII = /^[\x00-\x7f]*$/

export function normalizeSpaces(text: string): string {
  return text.replace(/\s+/g, " ").trim()
}

// Locale-independent: compatibility forms split, accents and the dot of İ dropped, then lower case.
export function fold(text: string): string {
  if (ASCII.test(text)) return text.toLowerCase()
  return text.normalize("NFKD").replace(MARKS, "").toLowerCase().replace(FINAL_SIGMA, "σ")
}

// fold() per code point, with where each folded unit came from in the original.
export function foldMapped(text: string): { folded: string; starts: number[]; ends: number[] } {
  if (ASCII.test(text)) {
    const offsets = Array.from({ length: text.length }, (_, index) => index)
    return { folded: text.toLowerCase(), starts: offsets, ends: offsets.map((index) => index + 1) }
  }
  let folded = ""
  const starts: number[] = []
  const ends: number[] = []
  let at = 0
  for (const char of text) {
    const part = char.length === 1 && char.charCodeAt(0) < 0x80 ? char.toLowerCase() : fold(char)
    folded += part
    for (let index = 0; index < part.length; index++) {
      starts.push(at)
      ends.push(at + char.length)
    }
    at += char.length
  }
  return { folded, starts, ends }
}

// The folded words of a query; a match must contain every one.
export function queryWords(query: string): string[] {
  const normal = fold(normalizeSpaces(query))
  return normal === "" ? [] : normal.split(" ").filter((word) => word !== "")
}

export function matchesAll(folded: string, words: readonly string[]): boolean {
  return words.every((word) => folded.includes(word))
}
