import path from "node:path"

// Stored paths after a folder moved: pure helpers for the data files (JSON) Got6 keeps.

export type Move = { from: string; to: string }

// Separators and, on Windows, case do not matter; length is kept so a prefix can be cut at the same place.
function norm(value: string, win: boolean): string {
  const slashed = value.replaceAll("\\", "/")
  return win ? slashed.toLowerCase() : slashed
}

function isAbsolute(value: string): boolean {
  return path.isAbsolute(value) || /^[A-Za-z]:[\\/]/.test(value)
}

// The folder itself or anything inside it.
export function isAtOrUnder(folder: string, value: string, win: boolean): boolean {
  const a = norm(folder, win).replace(/\/+$/, "")
  const b = norm(value, win)
  return b === a || b.startsWith(`${a}/`)
}

// The new path when value is a moved folder or inside one, written in value's slash style; null otherwise.
// Only a whole path counts: text that merely mentions one is left alone.
export function movedPath(value: string, moves: readonly Move[], win: boolean): string | null {
  if (value.includes("\n") || !isAbsolute(value)) return null
  const move = [...moves].sort((a, b) => b.from.length - a.from.length).find((entry) => isAtOrUnder(entry.from, value, win))
  if (move === undefined) return null
  const forward = value.includes("/") && !value.includes("\\")
  const to = forward ? move.to.replaceAll("\\", "/") : move.to
  return to + value.slice(move.from.replace(/[\\/]+$/, "").length)
}

function mapStrings(value: unknown, change: (text: string) => string | null): { value: unknown; count: number } {
  if (typeof value === "string") {
    const next = change(value)
    return next === null ? { value, count: 0 } : { value: next, count: 1 }
  }
  if (Array.isArray(value)) {
    let count = 0
    const items = value.map((item) => {
      const mapped = mapStrings(item, change)
      count += mapped.count
      return mapped.value
    })
    return { value: items, count }
  }
  if (typeof value === "object" && value !== null) {
    let count = 0
    const entries = Object.entries(value).map(([key, item]) => {
      const mapped = mapStrings(item, change)
      count += mapped.count
      return [key, mapped.value]
    })
    return { value: Object.fromEntries(entries), count }
  }
  return { value, count: 0 }
}

function parsed(text: string): { ok: true; value: unknown } | { ok: false } {
  try {
    return { ok: true, value: JSON.parse(text) }
  } catch {
    return { ok: false }
  }
}

// A JSON data file with every stored path under a moved folder pointed at the new place; null when nothing changes
// or the file does not parse. Indentation and a final newline are kept as they were.
export function rewriteJsonPaths(text: string, moves: readonly Move[], win: boolean): { text: string; count: number } | null {
  if (moves.length === 0) return null
  const data = parsed(text)
  if (!data.ok) return null
  const mapped = mapStrings(data.value, (value) => {
    const next = movedPath(value, moves, win)
    return next === value ? null : next
  })
  if (mapped.count === 0) return null
  const indent = /^[[{]\r?\n( +)/.exec(text)?.[1].length ?? 0
  const end = text.endsWith("\n") ? "\n" : ""
  return { text: JSON.stringify(mapped.value, null, indent) + end, count: mapped.count }
}

// The folders right below root's subfolders (root/<a>/<b>) that stored paths point at or into.
export function referencedFolders(text: string, root: string, win: boolean): string[] {
  const data = parsed(text)
  if (!data.ok) return []
  const found = new Map<string, string>()
  mapStrings(data.value, (value) => {
    if (value.includes("\n") || !isAbsolute(value) || !isAtOrUnder(root, value, win)) return null
    const parts = value.slice(root.replace(/[\\/]+$/, "").length).split(/[\\/]+/).filter((part) => part !== "")
    if (parts.length < 2) return null
    const folder = path.join(root, parts[0], parts[1])
    found.set(norm(folder, win), folder)
    return null
  })
  return [...found.values()]
}
