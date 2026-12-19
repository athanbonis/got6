import { expect, test } from "vitest"
import { checkRoleBody, parseRoleModels, withRoleChoice } from "../../src/shared/roleModels.js"

test("a stored value keeps only known roles with well-formed ids", () => {
  expect(parseRoleModels({ builder: { model: "opus", effort: "high" }, reviewer: { model: "bad id!" }, quiet: { model: 3 }, boss: { model: "x" }, lead: [] })).toEqual({ builder: { model: "opus", effort: "high" } })
  expect(parseRoleModels(null)).toEqual({})
  expect(parseRoleModels("x")).toEqual({})
})

test("a choice sets, changes and clears one role; no change returns the same object", () => {
  const one = withRoleChoice({}, "builder", { model: "opus", effort: null })
  expect(one).toEqual({ builder: { model: "opus" } })
  expect(withRoleChoice(one, "builder", { model: "opus", effort: null })).toBe(one)
  expect(withRoleChoice(one, "reviewer", { model: null, effort: "low" })).toEqual({ builder: { model: "opus" }, reviewer: { effort: "low" } })
  expect(withRoleChoice(one, "builder", { model: null, effort: null })).toEqual({})
  const empty = {}
  expect(withRoleChoice(empty, "lead", { model: null, effort: null })).toBe(empty)
})

test("a request body needs a role; model and effort may be null or left out", () => {
  expect(checkRoleBody({ role: "quiet", model: null })).toEqual({ ok: true, role: "quiet", model: null, effort: null })
  expect(checkRoleBody({ role: "reviewer", model: "opus", effort: "low" })).toEqual({ ok: true, role: "reviewer", model: "opus", effort: "low" })
  expect(checkRoleBody({ role: "boss" })).toEqual({ ok: false })
  expect(checkRoleBody({ role: "lead", model: "--bad flag" })).toEqual({ ok: false })
  expect(checkRoleBody(null)).toEqual({ ok: false })
})
