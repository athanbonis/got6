// Parsers for git's own output. Pure; the commands live in git.mjs.

// `git worktree list --porcelain`: { path, head, branch } per worktree; bare and prunable ones left out.
export function parseWorktrees(text) {
  const list = []
  for (const block of text.split(/\r?\n\r?\n/)) {
    const fields = new Map()
    for (const line of block.split(/\r?\n/)) {
      const space = line.indexOf(" ")
      fields.set(space < 0 ? line : line.slice(0, space), space < 0 ? "" : line.slice(space + 1))
    }
    if (!fields.has("worktree") || fields.has("bare") || fields.has("prunable")) continue
    const ref = fields.get("branch") ?? null
    list.push({ path: fields.get("worktree"), head: fields.get("HEAD") ?? "", branch: ref === null ? null : ref.replace(/^refs\/heads\//, "") })
  }
  return list
}

// `git diff --name-status -z -M`: { status, path, old } per file (old only for renames).
export function parseNameStatus(text) {
  const parts = text.split("\0")
  const files = []
  for (let i = 0; i < parts.length; ) {
    const status = parts[i]
    if (status === "") {
      i++
      continue
    }
    const letter = status[0]
    if (letter === "R" || letter === "C") {
      files.push({ status: letter, old: parts[i + 1], path: parts[i + 2] })
      i += 3
    } else {
      files.push({ status: letter, path: parts[i + 1] })
      i += 2
    }
  }
  return files.filter((file) => file.path !== undefined && file.path !== "")
}

// `git diff -U0`: Map of new path to the line numbers added or changed.
export function parseAddedLines(text) {
  const added = new Map()
  let current = null
  for (const line of text.split(/\r?\n/)) {
    if (line.startsWith("+++ ")) {
      const target = line.slice(4)
      current = target === "/dev/null" ? null : target.replace(/^"?b\//, "").replace(/"$/, "")
      if (current !== null && !added.has(current)) added.set(current, [])
      continue
    }
    const hunk = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/.exec(line)
    if (hunk && current !== null) {
      const start = Number(hunk[1])
      const count = hunk[2] === undefined ? 1 : Number(hunk[2])
      for (let k = 0; k < count; k++) added.get(current).push(start + k)
    }
  }
  return added
}

// `git log --format=@@%H --name-only`: Map of path to the number of commits that touched it.
export function parseChurn(text) {
  const counts = new Map()
  let seen = new Set()
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim()
    if (line.startsWith("@@")) {
      seen = new Set()
      continue
    }
    if (line === "" || seen.has(line)) continue
    seen.add(line)
    counts.set(line, (counts.get(line) ?? 0) + 1)
  }
  return counts
}

// `git cat-file --batch` output for the names asked, in order: text, or null when missing.
export function parseCatFile(buffer, count) {
  const out = []
  let at = 0
  for (let k = 0; k < count && at < buffer.length; k++) {
    const newline = buffer.indexOf(0x0a, at)
    if (newline < 0) break
    const header = buffer.subarray(at, newline).toString("utf8")
    at = newline + 1
    const match = /^[0-9a-f]+ (\w+) (\d+)$/.exec(header)
    if (!match) {
      out.push(null)
      continue
    }
    const size = Number(match[2])
    const body = buffer.subarray(at, at + size)
    out.push(match[1] === "blob" && !body.subarray(0, 8000).includes(0) ? body.toString("utf8") : null)
    at += size + 1
  }
  while (out.length < count) out.push(null)
  return out
}
