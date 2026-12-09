// Where a dragged space or group would land in the sidebar, from the pointer's height.

export type DragItem = { kind: "space"; id: string; groupId: string | null } | { kind: "group"; id: string }

// One row of the sidebar's space sections, top to bottom; groupId null is the Spaces section.
export type DropRow = { kind: "header"; groupId: string | null; top: number; bottom: number } | { kind: "space"; spaceId: string; groupId: string | null; top: number; bottom: number }

export type Drop = { kind: "space"; groupId: string | null; before: string | null } | { kind: "group"; before: string | null }

// The line or highlight that shows the drop.
export interface DropMark {
  key: string
  edge: "before" | "after" | "into"
}

export const spaceKey = (id: string): string => `space:${id}`
export const headerKey = (groupId: string | null): string => `header:${groupId ?? ""}`
export const blockKey = (groupId: string): string => `block:${groupId}`

export function markEdge(mark: DropMark | null, key: string): DropMark["edge"] | null {
  return mark?.key === key ? mark.edge : null
}

function distance(row: DropRow, y: number): number {
  if (y < row.top) return row.top - y
  if (y > row.bottom) return y - row.bottom
  return 0
}

function nearest(rows: readonly DropRow[], y: number): number {
  let best = -1
  rows.forEach((row, index) => {
    if (best === -1 || distance(row, y) < distance(rows[best], y)) best = index
  })
  return best
}

function nextSpaceIn(rows: readonly DropRow[], index: number, groupId: string | null): string | null {
  const next = rows[index + 1]
  return next?.kind === "space" && next.groupId === groupId ? next.spaceId : null
}

function groupOrder(rows: readonly DropRow[]): string[] {
  return [...new Set(rows.flatMap((row) => (row.groupId === null ? [] : [row.groupId])))]
}

function spaceDrop(item: Extract<DragItem, { kind: "space" }>, rows: readonly DropRow[], y: number): { drop: Drop; mark: DropMark } | null {
  const index = nearest(rows, y)
  const row = rows[index]
  if (row === undefined) return null
  const { groupId } = row
  let drop: Drop
  let mark: DropMark
  if (row.kind === "header") {
    drop = { kind: "space", groupId, before: null }
    mark = { key: headerKey(groupId), edge: "into" }
  } else if (y < (row.top + row.bottom) / 2) {
    drop = { kind: "space", groupId, before: row.spaceId }
    mark = { key: spaceKey(row.spaceId), edge: "before" }
  } else {
    drop = { kind: "space", groupId, before: nextSpaceIn(rows, index, groupId) }
    mark = { key: spaceKey(row.spaceId), edge: "after" }
  }
  // Dropping where it already is changes nothing.
  if (groupId === item.groupId) {
    const own = rows.findIndex((other) => other.kind === "space" && other.spaceId === item.id)
    if (drop.before === item.id || (own !== -1 && drop.before === nextSpaceIn(rows, own, groupId))) return null
  }
  return { drop, mark }
}

function groupDrop(item: Extract<DragItem, { kind: "group" }>, rows: readonly DropRow[], y: number): { drop: Drop; mark: DropMark } | null {
  const order = groupOrder(rows)
  const row = rows[nearest(rows, y)]
  if (row === undefined || order.length === 0) return null
  let before: string | null
  let mark: DropMark
  // Spaces is the last section, so over it a group goes last.
  if (row.groupId === null) {
    before = null
    mark = { key: blockKey(order[order.length - 1]), edge: "after" }
  } else {
    const target = row.groupId
    const block = rows.filter((other) => other.groupId === target)
    const middle = (Math.min(...block.map((other) => other.top)) + Math.max(...block.map((other) => other.bottom))) / 2
    const after = y >= middle
    before = after ? (order[order.indexOf(target) + 1] ?? null) : target
    mark = { key: blockKey(target), edge: after ? "after" : "before" }
  }
  const next = order[order.indexOf(item.id) + 1] ?? null
  if (before === item.id || before === next) return null
  return { drop: { kind: "group", before }, mark }
}

export function dropTarget(item: DragItem, rows: readonly DropRow[], y: number): { drop: Drop; mark: DropMark } | null {
  return item.kind === "space" ? spaceDrop(item, rows, y) : groupDrop(item, rows, y)
}
