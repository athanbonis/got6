import { expect, test } from "vitest"
import { effortChoices, nextChoice, roleRows, type RoleView } from "../../web/src/roleModelRows.js"

const view: RoleView = {
  roles: [
    { role: "lead", label: "Lead", model: null, effort: null },
    { role: "builder", label: "Builder", model: "sonnet", effort: "high" },
    { role: "reviewer", label: "Reviewer", model: "gone", effort: "max" },
  ],
  kinds: [
    { kind: "a", label: "Alpha", models: [{ id: "sonnet", label: "Sonnet" }], efforts: [{ id: "low", label: "low" }, { id: "high", label: "high" }] },
    { kind: "b", label: "Beta", models: [{ id: "luna", label: "Luna" }], efforts: [{ id: "low", label: "low" }, { id: "max", label: "max" }] },
    { kind: "c", label: "Gamma", models: [], efforts: [] },
  ],
}

test("rows list only kinds with models, one group each, and show Default for unset or unknown values", () => {
  const rows = roleRows(view)
  expect(rows[0]?.modelGroups.map((group) => group.label)).toEqual(["Alpha", "Beta"])
  expect(rows[0]).toMatchObject({ model: "", effort: "" })
  expect(rows[1]).toMatchObject({ model: "sonnet", effort: "high" })
  expect(rows[2]).toMatchObject({ model: "", effort: "max" })
})

test("a model narrows the effort levels to its own kind; Default offers each level once", () => {
  expect(effortChoices(view.kinds, "sonnet").map((option) => option.id)).toEqual(["low", "high"])
  expect(effortChoices(view.kinds, "luna").map((option) => option.id)).toEqual(["low", "max"])
  expect(effortChoices(view.kinds, null).map((option) => option.id)).toEqual(["low", "high", "max"])
})

test("changing the model drops an effort the new model's kind doesn't have", () => {
  expect(nextChoice(view, "builder", { model: "luna" })).toEqual({ model: "luna", effort: null })
  expect(nextChoice(view, "builder", { model: "" })).toEqual({ model: null, effort: "high" })
  expect(nextChoice(view, "lead", { effort: "low" })).toEqual({ model: null, effort: "low" })
})
