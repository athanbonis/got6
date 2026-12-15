import { expect, test } from "vitest"
import type { DoneEntry } from "../../src/shared/leadDone.js"
import { doneSpaceIds } from "../../src/shared/leadSpaceTurn.js"

const entry = (at: string, ...ids: (string | null)[]): DoneEntry => ({ at, tool: "t", summary: "", result: "", targets: ids.map((id) => ({ kind: "space", id: String(id), name: "n", workspaceId: id })) })

test("spaces in (from, to], once each in order; the desk, unknown and none are left out", () => {
  const entries = [entry("2026-12-15T10:00:00Z", "a"), entry("2026-12-15T10:02:00Z", "b", "desk", "gone", null), entry("2026-12-15T10:03:00Z", "b", "a"), entry("2026-12-15T10:09:00Z", "c")]
  const known = new Set(["a", "b", "c", "desk"])
  expect(doneSpaceIds(entries, Date.parse("2026-12-15T10:01:00Z"), Date.parse("2026-12-15T10:05:00Z"), known, "desk")).toEqual(["b", "a"])
  expect(doneSpaceIds(entries, Number.NEGATIVE_INFINITY, Number.NaN, known, "desk")).toEqual([])
})
