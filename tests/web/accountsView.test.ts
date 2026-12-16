import { expect, test } from "vitest"
import type { AccountUsage } from "../../src/shared/types.js"
import { accountErrorText, accountUsageFor, folderExample, foundFolderText, isAccountsList, parseStatuses, pickableKinds, FORGET_TEXT, removeConfirmText, ringsText, safeSignInLink, sameLoginNotes, signInWhere, statusText, usageNoteFor, withAccountTag } from "../../web/src/accountsView.js"

const item = { id: "abc123", label: "Work", owner: "Claude Code - Work", users: [], signIn: { command: "claude", env: { CLAUDE_CONFIG_DIR: "C:/d/accounts/claude/abc123" }, folder: "C:/d/accounts/claude/abc123", line: '$env:CLAUDE_CONFIG_DIR="C:/d/accounts/claude/abc123"; claude', shell: "powershell" as const, window: true } }
const list = { enabled: true, kinds: [{ kind: "claude", label: "Claude Code", fallback: true, accounts: [item], kept: [] }, { kind: "codex", label: "Codex", fallback: true, accounts: [], kept: [] }] }

test("the list is checked, and pickers only list kinds with added accounts", () => {
  expect(isAccountsList(list)).toBe(true)
  expect(isAccountsList({ enabled: true, kinds: [{ kind: "claude" }] })).toBe(false)
  // An old server's sign-in without the line is not taken.
  expect(isAccountsList({ ...list, kinds: [{ ...list.kinds[0], accounts: [{ ...item, signIn: { command: "claude", env: {}, folder: "x" } }] }] })).toBe(false)
  expect(isAccountsList({ ...list, kinds: [{ ...list.kinds[0], accounts: [{ ...item, folder: "/home/me/.claude-side" }] }] })).toBe(true)
  expect(pickableKinds(list).map((k) => k.kind)).toEqual(["claude"])
  expect(pickableKinds({ ...list, enabled: false })).toEqual([])
  expect(pickableKinds(null)).toEqual([])
})

test("sign-in line, remove confirm and tags are short and plain", () => {
  expect(signInWhere(item.signIn)).toMatch(/^Open PowerShell/)
  expect(signInWhere({ ...item.signIn, shell: "posix" })).toMatch(/^Open a terminal/)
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

test("an account in the owner's own folder is only forgotten, and the texts say so", () => {
  expect(removeConfirmText("Side", [], true)).toMatch(/only forgets it\. Your folder is never deleted/)
  expect(removeConfirmText("Side", ["fixer"], true)).toMatch(/^fixer is still on Side/)
  expect(FORGET_TEXT).toMatch(/folder .* stay/)
  for (const code of ["bad_folder", "no_folder", "default_folder", "folder_taken", "no_terminal"]) expect(accountErrorText(code)).not.toBe(accountErrorText("other"))
})

test("who is signed in reads short; the same email twice gets a gentle note", () => {
  const pro = { loggedIn: true, email: "me@example.com", plan: "pro", expiresAt: null }
  expect(statusText(pro)).toBe("Signed in as me@example.com · Pro")
  expect(statusText({ ...pro, plan: "max_5x" })).toBe("Signed in as me@example.com · Max 5x")
  expect(statusText({ ...pro, email: null, plan: null })).toBe("Signed in")
  expect(statusText({ loggedIn: false, email: null, plan: null, expiresAt: null })).toBe("Not signed in")
  expect(statusText(null)).toBeNull()
  expect(usageNoteFor({ ...pro, usage: "unavailable" })).toBe("Usage not available on this Mac yet")
  expect(usageNoteFor(pro)).toBeNull()
  expect(sameLoginNotes([{ label: "Default", status: pro }, { label: "Work", status: { ...pro, email: "ME@example.com" } }, { label: "Side", status: { ...pro, email: "b@x.y" } }])).toEqual(["Default and Work are the same login (me@example.com), so they share one plan."])
  expect(sameLoginNotes([{ label: "Default", status: pro }, { label: "Work", status: null }])).toEqual([])
})

test("statuses and found folders are checked; only an https sign-in link is shown", () => {
  expect(parseStatuses({ kinds: { claude: { default: { loggedIn: false, email: null, plan: null, expiresAt: null }, accounts: { abc123: { loggedIn: "yes" } } } } })).toEqual({ claude: { default: { loggedIn: false, email: null, plan: null, expiresAt: null }, accounts: { abc123: null } } })
  expect(parseStatuses(null)).toEqual({})
  expect(isAccountsList({ ...list, kinds: [{ ...list.kinds[0], accounts: [{ ...item, signIn: { ...item.signIn, browser: true } }] }] })).toBe(true)
  expect(isAccountsList({ ...list, kinds: [{ ...list.kinds[0], accounts: [{ ...item, signIn: { ...item.signIn, browser: "yes" } }] }] })).toBe(false)
  expect(safeSignInLink("https://claude.ai/oauth/authorize?x=1")).toBe("https://claude.ai/oauth/authorize?x=1")
  expect(safeSignInLink("javascript:alert(1)")).toBeNull()
  expect(safeSignInLink("http://claude.ai/")).toBeNull()
  expect(safeSignInLink(null)).toBeNull()
  expect(foundFolderText({ name: ".claude-smt", folder: "/home/me/.claude-smt", label: "smt" })).toBe("~/.claude-smt")
})

test("the folder example is named after the agent", () => {
  expect(folderExample("claude")).toBe("Full path, e.g. ~/.claude-side")
  expect(folderExample("codex")).toBe("Full path, e.g. ~/.codex-side")
})
