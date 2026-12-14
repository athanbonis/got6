import type { WithAlerts } from "./usage.js"

type Row = { paneId: string; workspaceId: string; at: string; quiet?: boolean }

// Rows within this long of the one above, from the same agent in the same space, fold into it.
export const GROUP_GAP_MS = 30 * 60_000

export type Grouped<R> = { item: WithAlerts<R>; folded: R[] }

// Newest first in, newest first out: each group shows its newest row and folds the rest under it. An alert line breaks a group.
export function groupRows<R extends Row>(items: readonly WithAlerts<R>[], gapMs: number = GROUP_GAP_MS): Grouped<R>[] {
  const groups: Grouped<R>[] = []
  let last: R | null = null
  for (const item of items) {
    const head = groups[groups.length - 1]
    if (item.kind === "row" && last !== null && head !== undefined && head.item.kind === "row" && sameGroup(last, item.row, gapMs)) {
      head.folded.push(item.row)
    } else {
      groups.push({ item, folded: [] })
    }
    last = item.kind === "row" ? item.row : null
  }
  return groups
}

function sameGroup(above: Row, row: Row, gapMs: number): boolean {
  const gap = Math.abs(Date.parse(above.at) - Date.parse(row.at))
  // A quiet turn of the lead never folds a shown reply under it, or the other way round.
  return above.paneId === row.paneId && above.workspaceId === row.workspaceId && (above.quiet === true) === (row.quiet === true) && Number.isFinite(gap) && gap <= gapMs
}
