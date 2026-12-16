// A file name pattern as in Glob, without a regular expression: * is any text in one name, ? is one character, ** is any
// number of folders, the rest is plain text. Any case. Each match takes at most pattern length times name length steps, so
// no pattern can hang the server.

const MAX_PATTERN = 200

export type NamePattern = { ok: true; matches: (parts: readonly string[]) => boolean } | { ok: false; message: string }

// How a name is compared: any case, and accents the same however the disk stores them.
const plain = (text: string): string => text.normalize("NFC").toLowerCase()

// The classic two-pointer wildcard match: on a miss, the last star takes one item more.
function matchItems(pattern: ArrayLike<string>, items: ArrayLike<string>, star: string, same: (want: string, item: string) => boolean): boolean {
  let p = 0
  let i = 0
  let starAt = -1
  let from = 0
  while (i < items.length) {
    if (p < pattern.length && pattern[p] === star) {
      starAt = p++
      from = i
    } else if (p < pattern.length && same(pattern[p], items[i])) {
      p++
      i++
    } else if (starAt >= 0) {
      p = starAt + 1
      i = ++from
    } else return false
  }
  while (p < pattern.length && pattern[p] === star) p++
  return p === pattern.length
}

const nameMatches = (pattern: string, name: string): boolean => matchItems(pattern, name, "*", (want, char) => want === "?" || want === char)

export function parseNamePattern(value: unknown, platform: NodeJS.Platform = process.platform): NamePattern {
  if (typeof value !== "string" || value.length > MAX_PATTERN) return { ok: false, message: `A name pattern is text of at most ${MAX_PATTERN} characters, such as *.ts or src/**/*.test.ts.` }
  if (/[{}]/.test(value)) return { ok: false, message: "A name pattern can't have { }: make one call for each ending." }
  const trimmed = plain(value.trim())
  const parts = (platform === "win32" ? trimmed.replaceAll("\\", "/") : trimmed).split("/").filter((part) => part !== "" && part !== ".")
  if (parts.length === 0) return { ok: false, message: "The name pattern is empty." }
  const [only] = parts
  if (parts.length === 1) return { ok: true, matches: (names) => nameMatches(only, plain(names.at(-1) ?? "")) }
  return { ok: true, matches: (names) => matchItems(parts, names.map(plain), "**", nameMatches) }
}
