import { expect, test } from "vitest"
import { actionResultText, cardActionLabel, checkCardActionInput, confirmText, needsConfirm, parseApplied, parseCardAction, type CardAction } from "../../src/shared/cardActions.js"
import { checkDecisionInput } from "../../src/shared/leadDesk.js"

test("file_bug names a draft id Got6 made; label, confirm and results round-trip", () => {
  expect(checkCardActionInput({ kind: "file_bug", draft: "bug-0a1b2c3d" })).toEqual({ kind: "file_bug", draft: "bug-0a1b2c3d" })
  expect(checkCardActionInput({ kind: "file_bug", draft: "bug-xyz" })).toBeNull()
  expect(checkCardActionInput({ kind: "file_bug", draft: "../etc" })).toBeNull()
  const action: CardAction = { kind: "file_bug", draft: "bug-0a1b2c3d" }
  expect(parseCardAction(JSON.parse(JSON.stringify(action)))).toEqual(action)
  expect(parseCardAction({ kind: "file_bug", draft: "nope" })).toBeNull()
  expect(cardActionLabel(action)).toBe("File bug report bug-0a1b2c3d")
  expect(needsConfirm(action)).toBe(true)
  expect(actionResultText(action, "failed")).toContain("not filed")
  expect(actionResultText(action, "gone")).toBe("Not done: the report is gone.")
  expect(parseApplied("failed")).toBe("failed")
})

test("resume_lead is Got6's own: saved and labelled, but the lead can't ask for it", () => {
  expect(checkCardActionInput({ kind: "resume_lead" })).toBeNull()
  expect(parseCardAction({ kind: "resume_lead" })).toEqual({ kind: "resume_lead" })
  expect(cardActionLabel({ kind: "resume_lead" })).toBe("Resume the lead")
  expect(actionResultText({ kind: "resume_lead" }, "already")).toBe("Already so: Resume the lead. Nothing changed.")
  expect(needsConfirm({ kind: "resume_lead" })).toBe(false)
})

test("only the allow-listed actions pass; mine only turns on", () => {
  expect(checkCardActionInput({ kind: "lead_messages", space: "api", on: true })).toEqual({ kind: "lead_messages", space: "api", on: true })
  expect(checkCardActionInput({ kind: "lead_messages", workspaceId: "w1", on: false })).toEqual({ kind: "lead_messages", space: "w1", on: false })
  expect(checkCardActionInput({ kind: "mine", agent: "alpha" })).toEqual({ kind: "mine", agent: "alpha", space: null })
  expect(checkCardActionInput({ kind: "mine", paneId: "w1:p1", on: true })).toEqual({ kind: "mine", agent: "w1:p1", space: null })
  expect(checkCardActionInput({ kind: "mine", agent: "alpha", on: false })).toBeNull()
  expect(checkCardActionInput({ kind: "lead_messages", space: "api" })).toBeNull()
  expect(checkCardActionInput({ kind: "merge", pr: "#1" })).toBeNull()
  expect(checkCardActionInput({ kind: "end_agent", agent: "alpha" })).toBeNull()
  expect(checkCardActionInput("mine")).toBeNull()
})

test("Got6 writes the label; only turning the switch on asks first", () => {
  expect(cardActionLabel({ kind: "lead_messages", space: "api", on: true })).toBe("Let the lead message agents in api")
  expect(cardActionLabel({ kind: "lead_messages", space: "api", on: false })).toBe("Stop the lead messaging agents in api")
  expect(cardActionLabel({ kind: "mine", agent: "alpha" })).toBe("Mark alpha as mine")
  expect(needsConfirm({ kind: "lead_messages", workspaceId: "w1", space: "api", on: true })).toBe(true)
  expect(needsConfirm({ kind: "lead_messages", workspaceId: "w1", space: "api", on: false })).toBe(false)
  expect(needsConfirm({ kind: "mine", paneId: "w1:p1", agent: "alpha", on: true })).toBe(false)
  expect(needsConfirm(null)).toBe(false)
  const mine: CardAction = { kind: "mine", paneId: "w1:p1", agent: "alpha", on: true }
  expect(actionResultText(mine, "done")).toBe("Done: Mark alpha as mine.")
  expect(actionResultText(mine, "already")).toBe("Already so: Mark alpha as mine. Nothing changed.")
  expect(actionResultText(mine, "gone")).toBe("Not done: alpha is gone.")
  expect(parseCardAction({ kind: "mine", paneId: "w1:p1", agent: "alpha", on: false })).toBeNull()
})

test("decide takes an action in place of an option's text; the label is Got6's, anything else is refused", () => {
  const base = { title: "Let the lead in?", pick: 0, why: "w", priority: "today" }
  const checked = checkDecisionInput({ ...base, options: [{ action: { kind: "lead_messages", space: "api", on: true } }, "Not now"] })
  expect(checked).toMatchObject({ ok: true, input: { options: ["Let the lead message agents in api", "Not now"], actions: [{ kind: "lead_messages", space: "api", on: true }, null] } })
  expect(checkDecisionInput({ ...base, options: ["Yes", "No"] })).not.toHaveProperty("input.actions")
  expect(checkDecisionInput({ ...base, options: [{ action: { kind: "merge" } }, "No"] }).ok).toBe(false)
  expect(checkDecisionInput({ ...base, options: [{ label: "Merge it" }, "No"] }).ok).toBe(true)
  expect(checkDecisionInput({ ...base, pick: "Mark alpha as mine", options: [{ action: { kind: "mine", agent: "alpha" } }, "No"] })).toMatchObject({ ok: true, input: { pick: 0 } })
})

test("attach_repo names a space and a GitHub org/repo; label, confirm and results round-trip", () => {
  expect(checkCardActionInput({ kind: "attach_repo", space: "Shop", repo: "https://github.com/acme/api.git" })).toEqual({ kind: "attach_repo", space: "Shop", repo: "acme/api" })
  expect(checkCardActionInput({ kind: "attach_repo", workspaceId: "w1", repo: "acme/api" })).toEqual({ kind: "attach_repo", space: "w1", repo: "acme/api" })
  expect(checkCardActionInput({ kind: "attach_repo", space: "Shop", repo: "C:/work/api" })).toBeNull()
  expect(checkCardActionInput({ kind: "attach_repo", repo: "acme/api" })).toBeNull()
  const action: CardAction = { kind: "attach_repo", workspaceId: "w1", space: "Shop", repo: "acme/api" }
  expect(parseCardAction(JSON.parse(JSON.stringify(action)))).toEqual(action)
  expect(parseCardAction({ kind: "attach_repo", workspaceId: "w1", space: "Shop", repo: "nope" })).toBeNull()
  expect(cardActionLabel(action)).toBe("Add acme/api to Shop's Extra repos")
  expect(needsConfirm(action)).toBe(true)
  expect(confirmText(action)).toContain("acme/api")
  expect(actionResultText(action, "done")).toBe("Done: Add acme/api to Shop's Extra repos.")
  expect(actionResultText(action, "failed")).toContain("nothing changed")
  expect(actionResultText(action, "gone")).toBe("Not done: Shop is gone.")
})

test("a clone card may name its space; old saved cards without a name still parse", () => {
  expect(checkCardActionInput({ kind: "clone", repo: "acme/api", space: " api " })).toEqual({ kind: "clone", repo: "acme/api", space: "api" })
  expect(checkCardActionInput({ kind: "clone", repo: "acme/api" })).toEqual({ kind: "clone", repo: "acme/api", space: null })
  expect(checkCardActionInput({ kind: "clone", repo: "acme/api", space: 5 })).toBeNull()
  expect(parseCardAction({ kind: "clone", repo: "acme/api" })).toEqual({ kind: "clone", repo: "acme/api" })
  const named: CardAction = { kind: "clone", repo: "acme/api", space: "api" }
  expect(parseCardAction(JSON.parse(JSON.stringify(named)))).toEqual(named)
  expect(cardActionLabel(named)).toBe("Let the lead clone acme/api for a project named api")
  expect(cardActionLabel({ kind: "clone", repo: "acme/api" })).toBe("Let the lead clone acme/api")
})
