import { expect, test } from "vitest"
import { groupRows } from "../../web/src/activityGroups.js"
import type { UsageAlert } from "../../src/shared/types.js"

const row = (paneId: string, workspaceId: string, at: string) => ({ kind: "row" as const, row: { paneId, workspaceId, at } })
const alert = { kind: "alert" as const, alert: {} as UsageAlert }
const shape = (groups: ReturnType<typeof groupRows>) => groups.map((group) => [group.item.kind === "row" ? group.item.row.at.slice(11, 16) : "alert", group.folded.length])

test("the newest row of the same agent in the same space shows, the rest fold under it", () => {
  const items = [row("p1", "w1", "2026-11-27T10:00:00Z"), row("p1", "w1", "2026-11-27T09:50:00Z"), row("p1", "w1", "2026-11-27T09:40:00Z"), row("p1", "w2", "2026-11-27T09:35:00Z"), row("p2", "w2", "2026-11-27T09:30:00Z")]
  expect(shape(groupRows(items))).toEqual([["10:00", 2], ["09:35", 0], ["09:30", 0]])
})

test("a long gap or an alert line starts a new group", () => {
  expect(shape(groupRows([row("p1", "w1", "2026-11-27T10:00:00Z"), row("p1", "w1", "2026-11-27T09:00:00Z")]))).toEqual([["10:00", 0], ["09:00", 0]])
  expect(shape(groupRows([row("p1", "w1", "2026-11-27T10:00:00Z"), alert, row("p1", "w1", "2026-11-27T09:59:00Z")]))).toEqual([["10:00", 0], ["alert", 0], ["09:59", 0]])
})

test("a quiet turn of the lead never folds a shown reply, or the other way round", () => {
  const quiet = { kind: "row" as const, row: { paneId: "p1", workspaceId: "w1", at: "2026-11-27T10:00:00Z", quiet: true } }
  expect(shape(groupRows([quiet, row("p1", "w1", "2026-11-27T09:50:00Z")]))).toEqual([["10:00", 0], ["09:50", 0]])
})
