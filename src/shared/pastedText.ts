// Where a long paste sits in a sent message's text; the chat shows it collapsed.
export interface PastedRange {
  start: number
  end: number
}

export const MAX_PASTES_PER_MESSAGE = 20

function isRange(value: unknown): value is PastedRange {
  return typeof value === "object" && value !== null && "start" in value && "end" in value && Number.isInteger(value.start) && Number.isInteger(value.end)
}

// In order, not overlapping, inside the text; [] when absent, null when anything is off.
export function parsePastedRanges(value: unknown, textLength: number): PastedRange[] | null {
  if (value === undefined) return []
  if (!Array.isArray(value) || value.length > MAX_PASTES_PER_MESSAGE) return null
  const ranges: PastedRange[] = []
  let from = 0
  for (const item of value) {
    if (!isRange(item) || item.start < from || item.end <= item.start || item.end > textLength) return null
    ranges.push({ start: item.start, end: item.end })
    from = item.end
  }
  return ranges
}
