import { expect, test } from "vitest"
import { decisionLine, parseDecisionLine } from "../../src/server/spaces/decisionLog.js"

const AT = new Date(2026, 11, 1, 14, 5)
const entry = { at: AT, question: "Which DB?", answer: "Postgres", reason: "Team knows it", who: "owner", link: "card d1" }

test("a standard line parses into its five parts and the minute", () => {
  expect(parseDecisionLine(decisionLine(entry))).toEqual({ at: "2026-12-01 14:05", question: "Which DB?", answer: "Postgres", reason: "Team knows it", who: "owner", link: "card d1", tokens: {}, malformed: false })
})

test("a dash means empty", () => {
  const parsed = parseDecisionLine(decisionLine({ ...entry, reason: "", link: "" }))
  expect(parsed.reason).toBe("")
  expect(parsed.link).toBe("")
})

test("an optional 6th part holds key:value tokens", () => {
  const parsed = parseDecisionLine(`${decisionLine(entry)} · outcome:approved pr:acme/billing#214 commit:9e1b4c2 msg:m7`)
  expect(parsed.tokens).toEqual({ outcome: "approved", pr: "acme/billing#214", commit: "9e1b4c2", msg: "m7" })
  expect(parsed.malformed).toBe(false)
  expect(parsed.link).toBe("card d1")
})

test("a 6th part that is not key:value tokens makes the line malformed but keeps what it can", () => {
  const parsed = parseDecisionLine(`${decisionLine(entry)} · just words`)
  expect(parsed.tokens).toEqual({})
  expect(parsed.malformed).toBe(true)
  expect(parsed.question).toBe("Which DB?")
})

test("hand-written lines: no date, missing parts, no arrow", () => {
  expect(parseDecisionLine("- owner note without a date")).toMatchObject({ at: null, question: "owner note without a date", answer: "", malformed: true })
  expect(parseDecisionLine("- 2026-12-01 14:05 · Use tabs → Yes")).toMatchObject({ at: "2026-12-01 14:05", question: "Use tabs", answer: "Yes", reason: "", who: "", link: "", malformed: true })
  expect(parseDecisionLine("- 2026-12-01 14:05 · no arrow here · why")).toMatchObject({ question: "no arrow here", answer: "", reason: "why", malformed: true })
})

test("more than six parts is malformed", () => {
  expect(parseDecisionLine(`${decisionLine(entry)} · outcome:chat · extra`).malformed).toBe(true)
})
