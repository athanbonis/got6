import { expect, test } from "vitest"
import { choiceFrom, choicesFrom, leadEngineOf, sameWay } from "../../web/src/setupAgentsData.js"
import { parseLeadEngineView } from "../../web/src/leadEngineRow.js"

const row = { id: "claude", label: "Claude Code", kind: "agent", state: "ready", text: "ok", fix: null, command: null, link: null, login: true, facts: { canLead: true, hasGot6Tools: true, leadHeld: true, readOnly: false, beta: false, honours: ["chrome", "nope"] }, limits: [{ code: "beta", text: "Beta." }, { code: "held-lead", text: "Held." }, { code: "new", text: "?" }], provider: null }

test("a choice is read only when every part fits; unknown limits and features are dropped", () => {
  expect(choiceFrom(row)).toMatchObject({ id: "claude", login: true, facts: { honours: ["chrome"] }, limits: [{ code: "beta", text: "Beta." }, { code: "held-lead", text: "Held." }] })
  expect(choiceFrom({ ...row, state: "great" })).toBeNull()
  expect(choiceFrom({ ...row, kind: "provider" })).toBeNull()
  // A login or lead answer that is not a plain yes or no is "not known".
  expect(choiceFrom({ ...row, login: "yes", facts: { ...row.facts, canLead: undefined } })).toMatchObject({ login: null, facts: { canLead: null } })
})

test("the list keeps the server's order and leaves out a row that does not fit", () => {
  expect(choicesFrom({ choices: [{ ...row, id: "b" }, { id: "x" }, { ...row, id: "a" }], picks: ["a", 3] })).toMatchObject({ choices: [{ id: "b" }, { id: "a" }], picks: ["a"] })
  expect(choicesFrom({ error: "no" })).toBeNull()
})

test("the lead engine: kind and provider only, and no effective way when a start would fail", () => {
  const read = (body: unknown) => {
    const view = parseLeadEngineView(body)
    return view === null ? null : leadEngineOf(view)
  }
  const body = { choice: null, effective: { ok: true, automatic: true, run: { kind: "claude", provider: null, model: null } }, choices: [{ kind: "claude", provider: null, label: "Claude Code", canLead: true, ready: true, login: true, held: false }], providers: [] }
  expect(read(body)).toEqual({ choice: null, effective: { kind: "claude", provider: null }, rows: [{ kind: "claude", provider: null, label: "Claude Code", canLead: true, ready: true }] })
  expect(read({ ...body, choice: { kind: "claude", provider: "openrouter", model: "x" } })?.choice).toEqual({ kind: "claude", provider: "openrouter" })
  expect(read({ ...body, effective: { ok: false, error: "x" } })?.effective).toBeNull()
  // A choice that can't be read is never automatic.
  expect(read({ ...body, choice: { kind: 1 } })).toBeNull()
})

test("two ways to lead are the same by kind and provider", () => {
  expect(sameWay(null, null)).toBe(true)
  expect(sameWay({ kind: "claude", provider: null }, { kind: "claude", provider: "openrouter" })).toBe(false)
  expect(sameWay({ kind: "claude", provider: null }, null)).toBe(false)
})
