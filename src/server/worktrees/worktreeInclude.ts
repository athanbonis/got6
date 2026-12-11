import { checkSetupPath } from "../../shared/worktreeSetup.js"

// Got6's lines in a repo's include file (gitignore syntax; its name comes from the adapter) sit in one marked block; the rest is the owner's and is never changed.
export const BLOCK_START = "# got6: start"
export const BLOCK_END = "# got6: end"

export interface IncludeParts {
  // The files in Got6's block.
  files: string[]
  // Every line outside the block, as written.
  otherLines: string[]
}

function lines(text: string): string[] {
  const all = text.replace(/\r\n/g, "\n").split("\n")
  if (all.at(-1) === "") all.pop()
  return all
}

// Got6 writes each file anchored to the root ("/path"), so it matches that one file only.
export function readInclude(text: string | null): IncludeParts {
  const files: string[] = []
  const otherLines: string[] = []
  let inBlock = false
  for (const line of lines(text ?? "")) {
    const trimmed = line.trim()
    if (trimmed === BLOCK_START) inBlock = true
    else if (trimmed === BLOCK_END) inBlock = false
    else if (!inBlock) otherLines.push(line)
    else {
      const file = trimmed.startsWith("/") ? checkSetupPath(trimmed.slice(1)) : null
      if (file !== null && !files.includes(file)) files.push(file)
    }
  }
  return { files, otherLines }
}

// The new text with Got6's block replaced (or appended, or dropped when there are no files). Null when nothing is left at all.
export function withGot6Block(text: string | null, files: readonly string[]): string | null {
  const { otherLines } = readInclude(text)
  const block = files.length === 0 ? [] : [BLOCK_START, ...files.map((file) => `/${file}`), BLOCK_END]
  const kept = [...otherLines]
  while (kept.length > 0 && kept.at(-1)?.trim() === "") kept.pop()
  if (kept.length === 0 && block.length === 0) return null
  const gap = kept.length > 0 && block.length > 0 ? [""] : []
  return `${[...kept, ...gap, ...block].join("\n")}\n`
}

// A line for .git/info/exclude, added once.
export function withExcludeLine(text: string | null, line: string): string {
  const existing = lines(text ?? "")
  if (existing.some((entry) => entry.trim() === line)) return text ?? ""
  const base = text === null || text === "" ? "" : text.endsWith("\n") ? text : `${text}\n`
  return `${base}${line}\n`
}
