// Reads files from a checkout: plain files only (no links), capped in size, text only. Never writes.
import { lstat, readdir, readFile } from "node:fs/promises"
import path from "node:path"

export const MAX_FILE_BYTES = 512 * 1024
const MAX_REPORT_BYTES = 30 * 1024 * 1024

// The file's text, or null when it is missing, a link, too big, binary or outside the root.
export async function readText(root, rel, maxBytes = MAX_FILE_BYTES) {
  const full = path.resolve(root, rel)
  const inside = path.relative(root, full)
  if (inside === "" || inside.startsWith("..") || path.isAbsolute(inside)) return null
  try {
    const info = await lstat(full)
    if (!info.isFile() || info.size > maxBytes) return null
    const buffer = await readFile(full)
    if (buffer.subarray(0, 8000).includes(0)) return null
    return buffer.toString("utf8")
  } catch {
    return null
  }
}

export async function mtimeOf(root, rel) {
  try {
    return (await lstat(path.resolve(root, rel))).mtimeMs
  } catch {
    return 0
  }
}

const SKIP_DIRS = new Set(["node_modules", ".git", "obj", "dist", ".venv", "venv", "__pycache__", "vendor", ".worktrees", ".claude"])
const REPORT = /^(?:lcov\.info|coverage\.xml|.*cobertura.*\.xml)$/i

// Coverage reports already in the checkout: a bounded walk, at most `max` reports. [{ rel, mtime }]
export async function findReports(root, { depth = 4, maxDirs = 3000, max = 5 } = {}) {
  const found = []
  let queue = [{ dir: root, level: 0 }]
  let visited = 0
  while (queue.length > 0 && visited < maxDirs && found.length < max) {
    const next = []
    for (const { dir, level } of queue) {
      if (++visited > maxDirs) break
      let entries = []
      try {
        entries = await readdir(dir, { withFileTypes: true })
      } catch {
        continue
      }
      for (const entry of entries) {
        if (entry.isFile() && REPORT.test(entry.name)) {
          const full = path.join(dir, entry.name)
          const info = await lstat(full).catch(() => null)
          if (info !== null && info.size <= MAX_REPORT_BYTES) found.push({ rel: path.relative(root, full).replace(/\\/g, "/"), mtime: info.mtimeMs })
        } else if (entry.isDirectory() && level < depth && !SKIP_DIRS.has(entry.name)) {
          next.push({ dir: path.join(dir, entry.name), level: level + 1 })
        }
      }
    }
    queue = next
  }
  return found.sort((a, b) => a.rel.localeCompare(b.rel)).slice(0, max)
}

export const readReport = (root, rel) => readText(root, rel, MAX_REPORT_BYTES)
