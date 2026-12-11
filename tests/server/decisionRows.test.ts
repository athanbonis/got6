import { expect, test } from "vitest"
import { decisionLine, DECISIONS_HEADER } from "../../src/server/spaces/decisionLog.js"
import { buildLog, cardOutcome, fileHash, lineHash, type SourceFile } from "../../src/server/spaces/decisionRows.js"
import type { Decision } from "../../src/shared/leadDesk.js"

const at = (minute: number): Date => new Date(2026, 11, 1, 10, minute)
const line = (minute: number, over: Partial<{ question: string; reason: string; link: string }> = {}): string => decisionLine({ at: at(minute), question: "Q", answer: "A", reason: "R", who: "owner", link: "card c1", ...over })
const space = { id: "w1", label: "alpha", archived: false }
const source = (text: string | null, over: Partial<SourceFile> = {}): SourceFile => ({ space, file: "f.md", text, known: null, ...over })
const card = (over: Partial<Decision>): Decision => ({ id: "c1", title: "Merge?", options: ["Merge", "Wait"], pick: 0, why: "", assumed: [], priority: "today", about: { workspaceId: "w1", space: "alpha", paneId: null, agent: null, sessionId: null, pr: null }, at: "2026-12-01T10:00:00.000Z", answer: { option: 0, at: "x" }, ...over })

test("rows come from every file, with the space and the line as written", () => {
  const log = buildLog([source(`${DECISIONS_HEADER}${line(1)}\n${line(2)}\n`), source(`${line(3)}\n`, { space: { id: "w2", label: "beta", archived: false } })], () => undefined)
  expect(log.rows.map((row) => row.space)).toEqual(["alpha", "alpha", "beta"])
  expect(log.rows[0]?.raw).toBe(line(1))
  expect(new Set(log.rows.map((row) => row.id)).size).toBe(3)
  expect(log.warnings).toEqual([])
})

test("an archived space is still shown, marked archived", () => {
  const log = buildLog([source(`${line(1)}\n`, { space: { id: "w9", label: "old", archived: true } })], () => undefined)
  expect(log.rows[0]).toMatchObject({ space: "old", archived: true })
})

test("an unreadable file gives a warning and the rest still shows", () => {
  const log = buildLog([source(null, { error: "locked", space: { id: "w2", label: "beta", archived: false } }), source(`${line(1)}\n`)], () => undefined)
  expect(log.rows).toHaveLength(1)
  expect(log.warnings).toEqual([{ space: "beta", kind: "unreadable", text: "beta: decisions file could not be read (locked)." }])
})

test("a missing file (no error) is just no decisions", () => {
  expect(buildLog([source(null)], () => undefined)).toEqual({ rows: [], warnings: [] })
})

test("edited: no record means no mark; a line not written by Got6 is marked", () => {
  const written = line(1)
  const text = `${DECISIONS_HEADER}${written}\n${line(2)}\n`
  expect(buildLog([source(text)], () => undefined).rows.map((row) => row.edited)).toEqual([false, false])
  const known = { lines: [lineHash(written)], file: fileHash(`${DECISIONS_HEADER}${written}\n`) }
  const log = buildLog([source(text, { known })], () => undefined)
  expect(log.rows.map((row) => row.edited)).toEqual([false, true])
})

test("edited: a changed line is marked; an untouched file has no mark and no warning", () => {
  const written = line(1)
  const text = `${DECISIONS_HEADER}${written}\n`
  const known = { lines: [lineHash(written)], file: fileHash(text) }
  expect(buildLog([source(text, { known })], () => undefined)).toMatchObject({ rows: [{ edited: false }], warnings: [] })
  const changed = buildLog([source(`${DECISIONS_HEADER}${line(1, { reason: "changed by hand" })}\n`, { known })], () => undefined)
  expect(changed.rows[0]?.edited).toBe(true)
})

test("edited: a removed line leaves a file note", () => {
  const a = line(1)
  const b = line(2)
  const known = { lines: [lineHash(a), lineHash(b)], file: fileHash(`${DECISIONS_HEADER}${a}\n${b}\n`) }
  const log = buildLog([source(`${DECISIONS_HEADER}${a}\n`, { known })], () => undefined)
  expect(log.rows[0]?.edited).toBe(false)
  expect(log.warnings).toEqual([{ space: "alpha", kind: "edited", text: "alpha: decisions file was changed outside Got6." }])
})

test("outcome: a token wins; a space link is chat; an old card is back-filled from its history, else answered", () => {
  const cards = new Map([["c1", card({})], ["c2", card({ id: "c2", answer: { option: 1, at: "x" } })], ["c4", card({ id: "c4", pick: null })]])
  const lines = [`${line(1)} · outcome:declined`, line(2, { link: "#/space/w1" }), line(3), line(4, { link: "card c2" }), line(5, { link: "card gone" }), line(6, { link: "card c4" }), `${line(7)} · outcome:bogus`]
  const log = buildLog([source(`${lines.join("\n")}\n`)], (id) => cards.get(id))
  expect(log.rows.map((row) => row.outcome)).toEqual(["declined", "chat", "approved", "changed", "answered", "answered", "approved"])
})

test("card outcome: the owner's own text is a change; no card or no answer is answered", () => {
  expect(cardOutcome(card({ answer: { option: null, text: "do x", at: "x" } }))).toBe("changed")
  expect(cardOutcome(card({ answer: null }))).toBe("answered")
  expect(cardOutcome(undefined)).toBe("answered")
})

test("pr, commit and msg tokens reach the row; an empty reason stays empty for the view", () => {
  const log = buildLog([source(`${line(1, { reason: "" })} · pr:acme/x#2 commit:abc msg:m1\n`)], () => undefined)
  expect(log.rows[0]).toMatchObject({ reason: "", pr: "acme/x#2", commit: "abc", msg: "m1" })
})

test("hashes ignore trailing spaces on a line", () => {
  expect(lineHash("- x  ")).toBe(lineHash("- x"))
})
