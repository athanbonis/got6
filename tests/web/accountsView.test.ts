import { expect, test } from "vitest"
import type { AccountUsage } from "../../src/shared/types.js"
import { accountErrorText, accountUsageFor, isAccountsList, pickableKinds, removeConfirmText, ringsText, signInCommand, withAccountTag } from "../../web/src/accountsView.js"

const item = { id: "abc123", label: "Work", owner: "Claude Code - Work", users: [], signIn: { command: "claude", env: { CLAUDE_CONFIG_DIR: "C:/d/accounts/claude/abc123" }, folder: "C:/d/accounts/claude/abc123" } }
const list = { enabled: true, kinds: [{ kind: "claude", label: "Claude Code", fallback: true, accounts: [item], kept: [] }, { kind: "codex", label: "Codex", fallback: true, accounts: [], kept: [] }] }

test("the list is checked, and pickers only list kinds with added accounts", () => {
  expect(isAccountsList(list)).toBe(true)
  expect(isAccountsList({ enabled: true, kinds: [{ kind: "claude" }] })).toBe(false)
  expect(pickableKinds(list).map((k) => k.kind)).toEqual(["claude"])
  expect(pickableKinds({ ...list, enabled: false })).toEqual([])
  expect(pickableKinds(null)).toEqual([])
})

test("sign-in line, remove confirm and tags are short and plain", () => {
  expect(signInCommand(item.signIn)).toBe('CLAUDE_CONFIG_DIR="C:/d/accounts/claude/abc123" claude')
  expect(removeConfirmText("Work", [])).toContain("login folder stays")
  expect(removeConfirmText("Work", ["fixer"])).toMatch(/^fixer is still on Work/)
  expect(removeConfirmText("Work", ["a", "b"])).toMatch(/^a, b are still on Work/)
  expect(withAccountTag("claude", "Work")).toBe("claude · Work")
  expect(withAccountTag(null, "Work")).toBe("Work")
  expect(withAccountTag("claude", undefined)).toBe("claude")
  expect(accountErrorText("bad_label")).toMatch(/other account/)
})

test("rings match by owner and read short", () => {
  const usage: AccountUsage = { owner: "Claude Code - Work", fiveHour: { percent: 40, resetsAt: 9 }, sevenDay: null, at: 1, problem: null }
  expect(accountUsageFor("Claude Code - Work", [usage])).toBe(usage)
  expect(accountUsageFor("Claude Code", [usage])).toBeNull()
  expect(ringsText(usage)).toBe("5h 40%")
  expect(ringsText(null)).toBeNull()
})
