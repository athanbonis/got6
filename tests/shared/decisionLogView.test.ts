import { expect, test } from "vitest"
import { exportText, filterRows, searchRows, sensitiveKinds, type LogRow, type LogWarning } from "../../src/shared/decisionLogView.js"

let n = 0
const row = (over: Partial<LogRow>): LogRow => ({ id: `r${++n}`, spaceId: "w1", space: "alpha", archived: false, at: "2026-12-01 10:00", question: "Which DB?", answer: "Postgres", reason: "Team knows it", who: "owner", link: "card c1", outcome: "approved", pr: "", commit: "", msg: "", raw: "- raw", edited: false, malformed: false, ...over })

test("keyword search needs every word, ignores case and accents, ranks question hits above others, newest first among equals", () => {
  const rows = [row({ question: "Cache", answer: "Redis", reason: "postgres is slow", at: "2026-12-02 10:00" }), row({ question: "Which DB?", answer: "Postgres" }), row({ question: "Naming", answer: "camelCase", reason: "" })]
  expect(searchRows(rows, "POSTGRES").map((one) => one.answer)).toEqual(["Postgres", "Redis"])
  expect(searchRows(rows, "postgres redis").map((one) => one.question)).toEqual(["Cache"])
  expect(searchRows(rows, "postgres naming")).toEqual([])
  expect(searchRows(rows, "  ")).toHaveLength(3)
  expect(searchRows([row({ answer: "Café" })], "cafe")).toHaveLength(1)
})

test("filters: space, outcome, who, dates; a row with no date is dropped by a date filter", () => {
  const rows = [row({ spaceId: "w1" }), row({ spaceId: "w2", outcome: "declined", who: "lead", at: "2026-11-01 09:00" }), row({ at: null })]
  const base = { space: null, outcome: null, who: null, from: null, to: null, q: "" }
  expect(filterRows(rows, base)).toHaveLength(3)
  expect(filterRows(rows, { ...base, space: "w2" })).toHaveLength(1)
  expect(filterRows(rows, { ...base, outcome: "declined" })).toHaveLength(1)
  expect(filterRows(rows, { ...base, who: "lead" })).toHaveLength(1)
  expect(filterRows(rows, { ...base, from: "2026-12-01" })).toHaveLength(1)
  expect(filterRows(rows, { ...base, to: "2026-11-30" })).toHaveLength(1)
  expect(filterRows(rows, { ...base, q: "postgres" })).toHaveLength(3)
})

test("markdown export: warning lines first, a table, archived and edited marked, empty reason spelled out, pipes escaped", () => {
  const warnings: LogWarning[] = [{ space: "beta", kind: "unreadable", text: "beta: decisions file could not be read (locked)." }]
  const text = exportText([row({ archived: true, edited: true, reason: "", answer: "a|b" })], warnings, "md")
  expect(text.split("\n")[0]).toBe("> Warning: beta: decisions file could not be read (locked).")
  expect(text).toContain("| When | Space | Question | Answer | Why | Who | Outcome | Notes |")
  expect(text).toContain("alpha (archived)")
  expect(text).toContain("no reason given")
  expect(text).toContain("a\\|b")
  expect(text).toContain("edited")
})

test("csv export: quotes cells, guards formulas, warning as the first line", () => {
  const text = exportText([row({ question: 'He said "hi", ok', answer: "=SUM(A1)", archived: true })], [{ space: "b", kind: "unreadable", text: "b: gone." }], "csv")
  const lines = text.split("\n")
  expect(lines[0]).toBe("# Warning: b: gone.")
  expect(lines[1]).toBe("date,space,question,answer,why,who,outcome,card,pr,commit,archived,edited")
  expect(lines[2]).toContain('"He said ""hi"", ok"')
  expect(lines[2]).toContain("'=SUM(A1)")
  expect(lines[2]).toContain(",yes,no")
})

test("csv export: cells starting with a tab or CR are guarded too", () => {
  const text = exportText([row({ answer: "\tcmd", reason: "\rcmd" })], [], "csv")
  expect(text).toContain("'\tcmd")
  expect(text).toContain('"\'\rcmd"')
})

test("csv export: a formula after leading spaces is guarded too", () => {
  const text = exportText([row({ answer: "  =SUM(A1)", reason: " @cmd", question: "a = b" })], [], "csv")
  expect(text).toContain("'  =SUM(A1)")
  expect(text).toContain("' @cmd")
  expect(text).not.toContain("'a = b")
})

test("sensitive text is spotted by kind", () => {
  expect(sensitiveKinds([row({})])).toEqual([])
  const kinds = sensitiveKinds([row({ answer: "use key sk-abcdefghijklmnopqrstuvwx" }), row({ reason: "mail ada@example.com" }), row({ question: "password: hunter2" }), row({ answer: "-----BEGIN PRIVATE KEY-----" })])
  expect(kinds).toEqual(["key or token", "email address", "password", "private key"])
})
