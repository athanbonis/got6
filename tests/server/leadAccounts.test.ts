import { expect, test } from "vitest"
import { accountsLine, pickLeadAccount, spaceAccountText } from "../../src/server/lead/leadAccounts.js"
import { findAccountByName } from "../../src/shared/accounts.js"

const claude = { kind: "claude", label: "Claude", defaultId: null, accounts: [{ id: "work01", label: "Work" }, { id: "side01", label: "Side" }] }
const codex = { kind: "codex", label: "Codex", defaultId: null, accounts: [{ id: "cwork1", label: "Work" }] }

test("an account by name or place, where 1 is the usual login", () => {
  expect(findAccountByName(claude.accounts, "work")).toEqual({ id: "work01", label: "Work" })
  expect(findAccountByName(claude.accounts, "2nd")).toEqual({ id: "work01", label: "Work" })
  expect(findAccountByName(claude.accounts, "third account")).toEqual({ id: "side01", label: "Side" })
  expect(findAccountByName(claude.accounts, "1")).toEqual({ id: null, label: "Usual login" })
  expect(findAccountByName(claude.accounts, "4th")).toBeUndefined()
  expect(findAccountByName(claude.accounts, "other")).toBeUndefined()
})

test("status lists the accounts in Settings order and marks the default; a space shows its own", () => {
  expect(accountsLine([{ ...claude, defaultId: "side01" }, { ...codex, accounts: [] }])).toMatch(/^Accounts · Claude: 1 Usual login, 2 Work, 3 Side \(default\)\./)
  expect(accountsLine([{ ...claude, accounts: [] }])).toBe("")
  expect(spaceAccountText([claude], (kind) => (kind === "claude" ? "work01" : null))).toBe(" · account: Work")
  expect(spaceAccountText([claude, codex], (kind) => (kind === "claude" ? "work01" : "cwork1"))).toBe(" · account: Claude Work, Codex Work")
  expect(spaceAccountText([claude], () => null)).toBe("")
  expect(spaceAccountText([claude], () => "usual")).toBe(" · account: Usual login")
})

test("the lead's pick: one kind, asks for the kind when a name fits two, names the usual login explicitly", () => {
  expect(pickLeadAccount([claude], "2nd", undefined)).toEqual({ ok: true, kind: "claude", kindLabel: "Claude", id: "work01", label: "Work" })
  expect(pickLeadAccount([claude, codex], "Side", undefined)).toMatchObject({ ok: true, kind: "claude", id: "side01" })
  expect(pickLeadAccount([claude, codex], "Work", undefined)).toEqual({ ok: false, error: expect.stringContaining("account_kind") })
  expect(pickLeadAccount([claude, codex], "Work", "codex")).toMatchObject({ ok: true, kind: "codex", id: "cwork1" })
  expect(pickLeadAccount([claude], "default", undefined)).toMatchObject({ ok: true, id: null })
  expect(pickLeadAccount([{ ...claude, defaultId: "work01" }], "usual login", undefined)).toMatchObject({ ok: true, id: "usual", label: "Usual login" })
  expect(pickLeadAccount([claude], "1st", undefined)).toMatchObject({ ok: true, id: "usual" })
  expect(pickLeadAccount([claude], "nope", undefined)).toEqual({ ok: false, error: expect.stringContaining("status") })
  expect(pickLeadAccount([{ ...claude, accounts: [] }], "2nd", undefined)).toEqual({ ok: false, error: expect.stringContaining("Settings") })
})
