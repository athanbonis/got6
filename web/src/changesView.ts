import type { ChangedFile, ChangeStatus } from "../../src/shared/changes.js"

export type DiffRowKind = "meta" | "hunk" | "context" | "add" | "del" | "note"
export interface DiffRow {
  kind: DiffRowKind
  text: string
  old: number | null
  new: number | null
}
// One line of the side-by-side view; wide rows span both sides.
export interface DiffPair {
  left: DiffRow | null
  right: DiffRow | null
  wide: boolean
}

export type ChangesError = "no_checkout" | "gone" | "not_changed" | "failed"

const HUNK = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/

export function diffRows(text: string): DiffRow[] {
  const lines = text.split("\n")
  if (lines[lines.length - 1] === "") lines.pop()
  const rows: DiffRow[] = []
  let inHunk = false
  let oldLine = 0
  let newLine = 0
  const row = (kind: DiffRowKind, line: string, old: number | null = null, next: number | null = null): void => {
    rows.push({ kind, text: line, old, new: next })
  }
  for (const line of lines) {
    const hunk = HUNK.exec(line)
    if (hunk) {
      inHunk = true
      oldLine = Number(hunk[1])
      newLine = Number(hunk[2])
      row("hunk", line)
    } else if (!inHunk || line.startsWith("diff ")) {
      inHunk = false
      row("meta", line)
    } else if (line.startsWith("+")) row("add", line.slice(1), null, newLine++)
    else if (line.startsWith("-")) row("del", line.slice(1), oldLine++, null)
    else if (line.startsWith("\\")) row("note", line)
    else row("context", line.slice(1), oldLine++, newLine++)
  }
  return rows
}

// Removed lines sit beside the added lines that follow them.
export function pairRows(rows: readonly DiffRow[]): DiffPair[] {
  const pairs: DiffPair[] = []
  let dels: DiffRow[] = []
  let adds: DiffRow[] = []
  const flush = (): void => {
    for (let i = 0; i < Math.max(dels.length, adds.length); i++) pairs.push({ left: dels[i] ?? null, right: adds[i] ?? null, wide: false })
    dels = []
    adds = []
  }
  for (const row of rows) {
    if (row.kind === "del") {
      if (adds.length > 0) flush()
      dels.push(row)
    } else if (row.kind === "add") adds.push(row)
    else {
      flush()
      pairs.push(row.kind === "context" ? { left: row, right: row, wide: false } : { left: row, right: null, wide: true })
    }
  }
  flush()
  return pairs
}

const MARKS: Record<ChangeStatus, string> = { added: "A", modified: "M", deleted: "D", renamed: "R" }

export function statusMark(status: ChangeStatus): string {
  return MARKS[status]
}

export function countsText(file: Pick<ChangedFile, "added" | "removed" | "binary">): string {
  if (file.binary) return "binary"
  if (file.added === null || file.removed === null) return ""
  return `+${file.added} −${file.removed}`
}

export function changesErrorFrom(status: number, body: unknown): ChangesError {
  const error = typeof body === "object" && body !== null && "error" in body ? body.error : null
  if (status === 404 && error === "no_checkout") return "no_checkout"
  if (status === 404 && error === "not_found") return "gone"
  if (status === 404 && error === "not_changed") return "not_changed"
  return "failed"
}

export function changesErrorText(error: ChangesError): string {
  if (error === "no_checkout") return "This agent has no git checkout."
  if (error === "gone") return "This agent is no longer running."
  if (error === "not_changed") return "That file has no changes now. Refresh the list."
  return "Could not read the changes. Try again."
}
