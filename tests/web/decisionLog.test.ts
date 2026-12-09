import { expect, test } from "vitest"
import type { LogRow } from "../../src/shared/decisionLogView.js"
import { askAnswer, exportName, groupByDay, reasonText, spaceOptions, whoOptions } from "../../web/src/decisionLog.js"

let n = 0
const row = (over: Partial<LogRow>): LogRow => ({ id: `r${++n}`, spaceId: "w1", space: "alpha", archived: false, at: "2026-12-01 10:00", question: "Which DB?", answer: "Postgres", reason: "Team knows it", who: "owner", link: "card c1", outcome: "approved", pr: "", commit: "", msg: "", raw: "- raw", edited: false, malformed: false, ...over })

test("rows group by day, newest day first; rows without a date come last", () => {
  const groups = groupByDay([row({ at: "2026-11-30 09:00" }), row({ at: null }), row({ at: "2026-12-01 08:00" }), row({ at: "2026-12-01 12:00" })])
  expect(groups.map((group) => [group.day, group.rows.length])).toEqual([["2026-12-01", 2], ["2026-11-30", 1], ["Unknown date", 1]])
})

test("an empty reason reads no reason given", () => {
  expect(reasonText(row({ reason: "" }))).toBe("no reason given")
  expect(reasonText(row({}))).toBe("Team knows it")
})

test("space and who choices count rows, keep archived spaces and are sorted", () => {
  const rows = [row({}), row({}), row({ spaceId: "w0", space: "zeta", archived: true, who: "lead" })]
  expect(spaceOptions(rows)).toEqual([{ id: "w1", label: "alpha", archived: false, count: 2 }, { id: "w0", label: "zeta", archived: true, count: 1 }])
  expect(whoOptions(rows)).toEqual(["lead", "owner"])
})

test("the ask box is keyword search: the best matches and how many", () => {
  const rows = Array.from({ length: 8 }, (_, index) => row({ question: `Postgres ${index}`, at: `2026-12-0${index + 1} 10:00` }))
  const found = askAnswer(rows, "postgres")
  expect(found.rows).toHaveLength(5)
  expect(found.total).toBe(8)
  expect(found.lead).toBe("8 decisions match. The 5 best:")
  expect(askAnswer(rows, "nothing here")).toEqual({ lead: "No decision matches those words.", rows: [], total: 0 })
  expect(askAnswer(rows, "  ")).toEqual({ lead: "Type a few words to look for.", rows: [], total: 0 })
  expect(askAnswer([row({})], "postgres").lead).toBe("1 decision matches:")
})

test("the export file is named by the day", () => {
  expect(exportName("md", new Date(2026, 11, 6))).toBe("got6-decisions-2026-12-06.md")
  expect(exportName("csv", new Date(2026, 0, 2))).toBe("got6-decisions-2026-01-02.csv")
})
