import type { ChangeCommit, ChangedFile, ChangeStatus } from "../../shared/changes.js"

// Pure readers of git's -z output for the Changes view.

export interface DiffEntry {
  status: ChangeStatus
  path: string
  oldPath: string | null
}

export interface LineCounts {
  added: number | null
  removed: number | null
  binary: boolean
}

export interface UntrackedFile {
  path: string
  // null when not counted.
  counts: LineCounts | null
}

const FIELD = "\x1f"
// Like git: a NUL in the first 8000 bytes means binary.
const BINARY_PROBE = 8000
const SAFE_BRANCH = /^[A-Za-z0-9._/-]+$/
const DEFAULT_NAMES = ["main", "master"]

function tokens(z: string): string[] {
  const parts = z.split("\0")
  if (parts[parts.length - 1] === "") parts.pop()
  return parts
}

function statusOf(letter: string): ChangeStatus {
  if (letter === "A" || letter === "C") return "added"
  if (letter === "D") return "deleted"
  if (letter === "R") return "renamed"
  return "modified"
}

// git diff --name-status -z: "M\0path\0", "R087\0old\0new\0".
export function parseNameStatus(z: string): DiffEntry[] {
  const parts = tokens(z)
  const entries: DiffEntry[] = []
  for (let i = 0; i < parts.length; i++) {
    const letter = (parts[i] ?? "").charAt(0)
    if (letter === "R" || letter === "C") {
      const oldPath = parts[++i] ?? ""
      const path = parts[++i] ?? ""
      entries.push(letter === "R" ? { status: "renamed", path, oldPath } : { status: "added", path, oldPath: null })
    } else {
      entries.push({ status: statusOf(letter), path: parts[++i] ?? "", oldPath: null })
    }
  }
  return entries.filter((entry) => entry.path !== "")
}

function count(text: string | undefined): number | null {
  return text !== undefined && /^\d+$/.test(text) ? Number(text) : null
}

// git diff --numstat -z: "3\t1\tpath\0", a rename as "3\t1\t\0old\0new\0", binary as "-\t-\t".
export function parseNumstat(z: string): Map<string, LineCounts> {
  const parts = tokens(z)
  const stats = new Map<string, LineCounts>()
  for (let i = 0; i < parts.length; i++) {
    const [added, removed, ...rest] = (parts[i] ?? "").split("\t")
    let path = rest.join("\t")
    if (path === "") {
      i++
      path = parts[++i] ?? ""
    }
    if (path === "") continue
    const binary = added === "-" && removed === "-"
    stats.set(path, binary ? { added: null, removed: null, binary } : { added: count(added), removed: count(removed), binary })
  }
  return stats
}

// git status --porcelain=v1 -z: "XY path\0"; a rename or copy carries its origin as the next entry.
export function parseUntracked(z: string): string[] {
  const parts = tokens(z)
  const untracked: string[] = []
  for (let i = 0; i < parts.length; i++) {
    const entry = parts[i] ?? ""
    const xy = entry.slice(0, 2)
    if (xy === "??") untracked.push(entry.slice(3))
    else if (/[RC]/.test(xy)) i++
  }
  return untracked.filter((path) => path !== "")
}

// git log -z --format=%h%x1f%ct%x1f%s
export function parseLog(z: string): ChangeCommit[] {
  const commits: ChangeCommit[] = []
  for (const record of tokens(z)) {
    const [sha, time, ...subject] = record.trim().split(FIELD)
    const seconds = count(time)
    if (!sha || seconds === null) continue
    commits.push({ sha, at: seconds * 1000, subject: subject.join(FIELD) })
  }
  return commits
}

export function mergeChanges(entries: readonly DiffEntry[], stats: ReadonlyMap<string, LineCounts>, untracked: readonly UntrackedFile[]): ChangedFile[] {
  const files = new Map<string, ChangedFile>()
  for (const entry of entries) {
    const counts = stats.get(entry.path) ?? { added: null, removed: null, binary: false }
    files.set(entry.path, { path: entry.path, oldPath: entry.oldPath, status: entry.status, ...counts, untracked: false })
  }
  for (const file of untracked) {
    if (files.has(file.path)) continue
    const counts = file.counts ?? { added: null, removed: null, binary: false }
    files.set(file.path, { path: file.path, oldPath: null, status: "added", ...counts, untracked: true })
  }
  return [...files.values()].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
}

// originHead: what refs/remotes/origin/HEAD points at; recordBase: the branch the agent started from.
export function baseCandidates(originHead: string | null, recordBase: string | null): string[] {
  const fromOrigin = originHead?.startsWith("refs/remotes/origin/") ? originHead.slice("refs/remotes/origin/".length) : null
  const names = [fromOrigin, recordBase, ...DEFAULT_NAMES].filter((name): name is string => name !== null && SAFE_BRANCH.test(name) && !name.startsWith("-") && !name.includes(".."))
  const refs: string[] = []
  for (const name of names) {
    for (const ref of [`refs/heads/${name}`, `refs/remotes/origin/${name}`]) if (!refs.includes(ref)) refs.push(ref)
  }
  return refs
}

// The short name shown for a base ref.
export function refLabel(ref: string): string {
  return ref.replace(/^refs\/heads\//, "").replace(/^refs\/remotes\//, "")
}

export function countText(bytes: Buffer): LineCounts {
  if (bytes.subarray(0, BINARY_PROBE).includes(0)) return { added: null, removed: null, binary: true }
  if (bytes.length === 0) return { added: 0, removed: 0, binary: false }
  let lines = 0
  for (const byte of bytes) if (byte === 0x0a) lines++
  if (bytes[bytes.length - 1] !== 0x0a) lines++
  return { added: lines, removed: 0, binary: false }
}

// A unified diff that adds the whole text as a new file.
export function newFileDiff(path: string, text: string): string {
  const head = `--- /dev/null\n+++ b/${path}\n`
  if (text === "") return head
  const lines = text.split("\n")
  const endsWithNewline = lines[lines.length - 1] === ""
  if (endsWithNewline) lines.pop()
  const range = lines.length === 1 ? "+1" : `+1,${lines.length}`
  const body = lines.map((line) => `+${line}\n`).join("")
  return `${head}@@ -0,0 ${range} @@\n${body}${endsWithNewline ? "" : "\\ No newline at end of file\n"}`
}

// Keeps at most maxBytes, ending on a whole line when there is one.
export function cutDiff(text: string, maxBytes: number): { text: string; cut: boolean } {
  const bytes = Buffer.from(text, "utf8")
  if (bytes.length <= maxBytes) return { text, cut: false }
  const kept = bytes.subarray(0, maxBytes).toString("utf8")
  const end = kept.lastIndexOf("\n")
  return { text: end === -1 ? kept : kept.slice(0, end + 1), cut: true }
}
