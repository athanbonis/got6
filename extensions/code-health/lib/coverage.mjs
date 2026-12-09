// Coverage from a report already in the folder (lcov.info or Cobertura XML). We never run tests to make one.

const posix = (file) => file.replace(/\\/g, "/")

// Map of report path to Map of line to hits.
export function parseLcov(text) {
  const files = new Map()
  let current = null
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim()
    if (line.startsWith("SF:")) {
      current = new Map()
      files.set(posix(line.slice(3)), current)
    } else if (line.startsWith("DA:") && current !== null) {
      const [number, hits] = line.slice(3).split(",")
      const at = Number(number)
      if (Number.isInteger(at)) current.set(at, Math.max(current.get(at) ?? 0, Number(hits) || 0))
    } else if (line === "end_of_record") {
      current = null
    }
  }
  return files
}

const attr = (tag, name) => new RegExp(`\\b${name}="([^"]*)"`).exec(tag)?.[1] ?? null

export function parseCobertura(text) {
  const files = new Map()
  for (const match of text.matchAll(/<class\b([^>]*)>([\s\S]*?)<\/class>/g)) {
    const name = attr(match[1], "filename")
    if (name === null) continue
    const file = posix(name)
    const lines = files.get(file) ?? new Map()
    for (const line of match[2].matchAll(/<line\b([^>]*)\/?>/g)) {
      const at = Number(attr(line[1], "number"))
      const hits = Number(attr(line[1], "hits"))
      if (Number.isInteger(at)) lines.set(at, Math.max(lines.get(at) ?? 0, Number.isFinite(hits) ? hits : 0))
    }
    files.set(file, lines)
  }
  return files
}

export function parseReport(name, text) {
  return /\.info$/i.test(name) ? parseLcov(text) : parseCobertura(text)
}

// The report's entry for a repo path: same path, or one ends with the other at a folder boundary.
export function entryFor(report, file) {
  if (report.has(file)) return report.get(file)
  let best = null
  for (const [key, lines] of report) {
    const match = key.endsWith(`/${file}`) || file.endsWith(`/${key}`)
    if (match && (best === null || key.length < best.key.length)) best = { key, lines }
  }
  return best?.lines ?? null
}

// Changed lines the report knows about, and how many of them ran. changed: Map of repo path to line numbers.
export function changedLineCoverage(reports, changed) {
  let known = 0
  let covered = 0
  for (const [file, lines] of changed) {
    const entry = reports.map((report) => entryFor(report, file)).find((found) => found !== null)
    if (!entry) continue
    for (const line of lines) {
      if (!entry.has(line)) continue
      known++
      if (entry.get(line) > 0) covered++
    }
  }
  return { known, covered, percent: known === 0 ? null : Math.round((covered / known) * 100) }
}
