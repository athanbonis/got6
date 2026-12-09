// Source with comments taken out (and string contents too, unless kept). Line breaks stay, so line numbers match.
import { usesHashComments } from "./languages.mjs"

export function stripSource(text, lang, { keepStrings = false } = {}) {
  const hash = usesHashComments(lang)
  let out = ""
  let i = 0
  const n = text.length
  const keep = (from, to) => {
    const part = text.slice(from, to)
    out += keepStrings ? part : part.replace(/[^\n]/g, "")
  }
  while (i < n) {
    const c = text[i]
    const next = text[i + 1]
    if (hash ? c === "#" : c === "/" && next === "/") {
      while (i < n && text[i] !== "\n") i++
      continue
    }
    if (!hash && c === "/" && next === "*") {
      const end = text.indexOf("*/", i + 2)
      const stop = end < 0 ? n : end + 2
      out += text.slice(i, stop).replace(/[^\n]/g, "")
      i = stop
      continue
    }
    if (c === '"' || c === "'" || (c === "`" && (lang === "js" || lang === "go"))) {
      const triple = c !== "`" && text.startsWith(c.repeat(3), i)
      const quote = triple ? c.repeat(3) : c
      // C# @"..." strings and Go `...` strings have no backslash escapes.
      const verbatim = (lang === "cs" && (text[i - 1] === "@" || (text[i - 1] === "$" && text[i - 2] === "@"))) || (lang === "go" && c === "`")
      let j = i + quote.length
      while (j < n) {
        if (!verbatim && text[j] === "\\") {
          j += 2
          continue
        }
        if (verbatim && lang === "cs" && text[j] === '"' && text[j + 1] === '"') {
          j += 2
          continue
        }
        if (text.startsWith(quote, j)) break
        // A plain one-line string ends at the line break (bad source; do not swallow the file).
        if (text[j] === "\n" && !triple && c !== "`" && !verbatim) break
        j++
      }
      const close = text.startsWith(quote, j) ? j + quote.length : j
      out += quote
      keep(i + quote.length, Math.min(j, n))
      if (close > j) out += quote
      i = close
      continue
    }
    out += c
    i++
  }
  return out
}
