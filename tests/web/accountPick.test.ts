import { createElement, type FunctionComponent } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { expect, test } from "vitest"
import type { AccountChoiceView } from "../../src/shared/accounts.js"
import { accountChipNote, accountConfirmText, accountLabel, accountMovedText, accountRelationText } from "../../web/src/accountPick.js"

// The model picker's account row: the marks, the line under it, the confirm and the after-switch line, and the row itself.

// A .tsx file: the root tsconfig (which checks tests) has no JSX, so it is imported by path.
const ROW = "../../web/src/AccountRow.js"
const { AccountRow } = (await import(ROW)) as { AccountRow: FunctionComponent<{ view: AccountChoiceView; picked: string; onPick: (id: string) => void }> }

const agent: AccountChoiceView = {
  list: [
    { id: "usual", label: "Usual login" },
    { id: "abc123", label: "studio" },
  ],
  defaultId: "usual",
  current: "abc123",
  inherited: "abc123",
  space: { name: "web-app", accountId: "abc123" },
}
const lead: AccountChoiceView = { list: agent.list, defaultId: "usual", current: "usual", inherited: "usual" }

test("chips mark the default and the space's account", () => {
  expect(accountChipNote(agent, "usual")).toBe("default")
  expect(accountChipNote(agent, "abc123")).toBe("space's")
  expect(accountChipNote({ ...agent, defaultId: "abc123" }, "abc123")).toBe("default · space's")
  expect(accountChipNote(lead, "abc123")).toBeNull()
  expect(accountLabel(agent, "gone00")).toBe("a removed account")
})

test("the line under the row: an agent against its space, the lead against the default", () => {
  expect(accountRelationText(agent, "abc123")).toBe("Same as its space: web-app uses studio.")
  expect(accountRelationText(agent, "usual")).toBe("web-app uses studio; this agent alone runs on Usual login.")
  expect(accountRelationText(lead, "usual")).toBe("The lead follows the default account from Settings.")
  expect(accountRelationText(lead, "abc123")).toBe("The lead stays on this account, whatever the default in Settings.")
})

test("the confirm says it is a fresh session with a handover note; the lead's leaves out the folder", () => {
  const lines = accountConfirmText("ui-polish", false, "studio", "Usual login")
  expect(lines[0]).toBe("ui-polish starts a fresh session on Usual login. It writes a handover note first, so it picks up where it left off.")
  expect(lines[1]).toContain("the studio session can't move over")
  expect(lines[2]).toBe("Same model and effort, same folder and branch. Usage counts against Usual login's plan.")
  expect(accountConfirmText("lead", true, "Usual login", "studio")[2]).toBe("Same model and effort. Usage counts against studio's plan.")
  expect(accountMovedText("studio", "Usual login")).toBe("Moved to Usual login: a fresh session, started from the handover note. The studio session is kept.")
})

test("the row: a chip per account with its mark; the fresh-session note only when another account is picked", () => {
  const same = renderToStaticMarkup(createElement(AccountRow, { view: agent, picked: "abc123", onPick: () => undefined }))
  expect(same).toContain("Account")
  expect(same).toContain("<small>space&#x27;s</small>")
  expect(same).toContain('aria-pressed="true"')
  expect(same).not.toContain("fresh session")
  const moved = renderToStaticMarkup(createElement(AccountRow, { view: agent, picked: "usual", onPick: () => undefined }))
  expect(moved).toContain("starts a fresh session with a handover note")
  expect(renderToStaticMarkup(createElement(AccountRow, { view: { ...agent, list: agent.list.slice(0, 1) }, picked: "usual", onPick: () => undefined }))).toBe("")
})
