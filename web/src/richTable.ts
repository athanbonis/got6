// GitHub-style pipe tables: a header row, a "---" separator, then body rows.

export type TableAlign = "left" | "center" | "right" | null

const SEPARATOR_CELL = /^(:?)-+(:?)$/

// The trimmed cells of a row, with "\|" kept as "|"; null when the line has no real pipe.
export function splitTableRow(line: string): string[] | null {
  let rest = line.trim()
  let piped = false
  if (rest.startsWith("|")) {
    rest = rest.slice(1)
    piped = true
  }
  const cells: string[] = []
  let current = ""
  let closed = false
  for (let index = 0; index < rest.length; index++) {
    const char = rest[index]
    if (char === "\\" && rest[index + 1] === "|") {
      current += "|"
      closed = false
      index++
    } else if (char === "|") {
      cells.push(current)
      current = ""
      piped = true
      closed = true
    } else {
      current += char
      closed = false
    }
  }
  // A closing pipe ends the last cell rather than starting an empty one.
  if (!closed || cells.length === 0) cells.push(current)
  return piped ? cells.map((cell) => cell.trim()) : null
}

// The column alignments a separator row sets, or null if the line is not one.
export function tableAlignments(line: string): TableAlign[] | null {
  const cells = splitTableRow(line)
  if (cells === null) return null
  const align: TableAlign[] = []
  for (const cell of cells) {
    const match = SEPARATOR_CELL.exec(cell)
    if (match === null) return null
    const [, left, right] = match
    align.push(left !== "" && right !== "" ? "center" : right !== "" ? "right" : left !== "" ? "left" : null)
  }
  return align
}

// Rows match the header's width: short ones are padded, extra cells dropped.
export function fitRow(cells: string[], width: number): string[] {
  return Array.from({ length: width }, (_, index) => cells[index] ?? "")
}
