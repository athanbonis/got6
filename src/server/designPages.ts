import { readdir, realpath, stat } from "node:fs/promises"
import path from "node:path"
import { isBelow } from "./htmlPreview.js"

// The HTML pages in a space's .superpowers/design folder and its reports/ folder, for the Lead chat's /artifacts. Read only.

export const MAX_DESIGN_PAGES = 20
const HTML_EXT = /\.html?$/i

export interface DesignPage {
  // The page's file name, shown on its chip.
  name: string
  // Absolute, real path; what the preview opens.
  path: string
  // Last change, ms since the epoch.
  at: number
}

async function pagesIn(root: string, folder: string): Promise<DesignPage[]> {
  const real = await realpath(folder).catch(() => null)
  // A folder that is a link leading out of the space is not read.
  if (real === null || !isBelow(root, real)) return []
  const entries = await readdir(real, { withFileTypes: true }).catch(() => [])
  const pages = await Promise.all(
    entries.map(async (entry): Promise<DesignPage | null> => {
      if (!entry.isFile() || !HTML_EXT.test(entry.name)) return null
      const file = path.join(real, entry.name)
      const info = await stat(file).catch(() => null)
      return info === null ? null : { name: entry.name, path: file, at: info.mtimeMs }
    }),
  )
  return pages.flatMap((page) => (page === null ? [] : [page]))
}

// Newest first (then by name), at most max, from every given folder of the space; none when the folders are missing.
export async function listDesignPages(roots: readonly string[], max: number = MAX_DESIGN_PAGES): Promise<DesignPage[]> {
  const found = await Promise.all(
    roots.map(async (root) => {
      const real = await realpath(root).catch(() => null)
      if (real === null) return []
      const design = path.join(real, ".superpowers", "design")
      return [...(await pagesIn(real, design)), ...(await pagesIn(real, path.join(design, "reports")))]
    }),
  )
  const seen = new Set<string>()
  return found
    .flat()
    .filter((page) => {
      const key = process.platform === "win32" ? page.path.toLowerCase() : page.path
      if (seen.has(key)) return false
      seen.add(key)
      return true
    })
    .sort((a, b) => b.at - a.at || a.name.localeCompare(b.name))
    .slice(0, max)
}
