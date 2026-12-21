// Which preview chips a message's text shows: one per local page (with its query and hash) and one per .md file, four of each.
import { findHtmlLinks, findMdLinks } from "./localPaths.js"

export const MAX_PREVIEW_CHIPS = 4
const MAX_MD_CHIPS = 4

// One chip per page, query and hash, in text order, at most four.
export function previewLinks<T extends { path: string; query: string; hash: string }>(links: readonly T[]): T[] {
  const seen = new Set<string>()
  const kept: T[] = []
  for (const link of links) {
    const key = `${link.path}${link.query}${link.hash}`
    if (seen.has(key)) continue
    seen.add(key)
    kept.push(link)
    if (kept.length === MAX_PREVIEW_CHIPS) break
  }
  return kept
}

// One chip per file, in text order, at most four.
export function mdChipPaths(links: readonly { path: string }[]): string[] {
  return [...new Set(links.map((link) => link.path))].slice(0, MAX_MD_CHIPS)
}

// The chips a text shows, as what each opens: a page with its query and hash, or a .md path.
export function chipTargets(text: string): string[] {
  const pages = previewLinks(findHtmlLinks(text)).map((link) => `${link.path}${link.query}${link.hash}`)
  return [...pages, ...mdChipPaths(findMdLinks(text))]
}

// The file a chip target opens, as a key: no query or hash; Windows paths whatever their slashes and case.
export function fileKey(target: string): string {
  const file = target.replace(/(\.html?)[?#].*$/i, "$1")
  return /^[A-Za-z]:[\\/]/.test(file) ? file.replace(/\\/g, "/").toLowerCase() : file
}
