import { expect, test } from "vitest"
import { claudeAccountFolderLabel, parseClaudeAuthStatus } from "../../src/server/engine/claude/claudeAuth.js"
import { keepStatusFields, withUsageNote } from "../../src/server/usage/accountStatus.js"

const FULL = {
  loggedIn: true,
  authMethod: "claude.ai",
  apiProvider: "firstParty",
  configDirectory: "C:\\Users\\me\\.claude-smt",
  loginExpiresAt: "2026-12-20T10:00:00.000Z",
  email: "me@example.com",
  orgId: "0f6b-secret-org",
  orgName: "me@example.com's Organization",
  subscriptionType: "pro",
  planTier: "default_claude_pro",
}

test("only loggedIn, email, the plan and the expiry are kept; the organization never is", () => {
  const status = parseClaudeAuthStatus(JSON.stringify(FULL))
  expect(status).toEqual({ loggedIn: true, email: "me@example.com", plan: "pro", expiresAt: Date.parse("2026-12-20T10:00:00.000Z") })
  expect(JSON.stringify(status)).not.toMatch(/org|Organization|configDirectory|Users/i)
  // planTier when there is no subscription type; seconds and ms both read as ms.
  expect(parseClaudeAuthStatus(JSON.stringify({ loggedIn: true, planTier: "max", loginExpiresAt: 1_800_000_000 }))).toEqual({ loggedIn: true, email: null, plan: "max", expiresAt: 1_800_000_000_000 })
  expect(parseClaudeAuthStatus(`\u001b[0m${JSON.stringify({ loggedIn: false, email: "x@y.z", orgName: "Org" })}\n`)).toEqual({ loggedIn: false, email: null, plan: null, expiresAt: null })
})

test("odd output gives null; odd fields are left out", () => {
  expect(parseClaudeAuthStatus("Not logged in")).toBeNull()
  expect(parseClaudeAuthStatus("{broken")).toBeNull()
  expect(parseClaudeAuthStatus(JSON.stringify({ email: "a@b.c" }))).toBeNull()
  expect(parseClaudeAuthStatus(JSON.stringify({ loggedIn: true, email: "<script>@x", subscriptionType: "pro; rm -rf /" }))).toEqual({ loggedIn: true, email: null, plan: null, expiresAt: null })
  expect(parseClaudeAuthStatus(`{"loggedIn":true,"pad":"${"x".repeat(70_000)}"}`)).toBeNull()
})

test("keepStatusFields drops anything a parser let through", () => {
  const leaky = { loggedIn: true, email: "me@example.com", plan: "pro", expiresAt: 5, orgName: "Org", orgId: "id" } as never
  expect(keepStatusFields(leaky)).toEqual({ loggedIn: true, email: "me@example.com", plan: "pro", expiresAt: 5 })
  expect(keepStatusFields({ loggedIn: false, email: "a@b.c", plan: "pro", expiresAt: 5, usage: "unavailable" })).toEqual({ loggedIn: false, email: null, plan: null, expiresAt: null })
})

test("login folders next to ~/.claude are found by name", () => {
  expect(claudeAccountFolderLabel(".claude-smt")).toBe("smt")
  expect(claudeAccountFolderLabel(".claude-work.2")).toBe("work.2")
  for (const name of [".claude", ".claude-", ".claude-/x", "claude-smt", ".claude-..", ".claude-a b", ".claude.json", ".claude-smt\\x"]) expect(claudeAccountFolderLabel(name), name).toBeNull()
})

test("macOS: signed in but no login file to read gives the usage note, never signed out", async () => {
  const signedIn = { loggedIn: true, email: "me@example.com", plan: "pro", expiresAt: null }
  expect(await withUsageNote(signedIn, "darwin", async () => null)).toEqual({ ...signedIn, usage: "unavailable" })
  expect(await withUsageNote(signedIn, "darwin", async () => true)).toEqual(signedIn)
  expect(await withUsageNote(signedIn, "win32", async () => null)).toEqual(signedIn)
  expect(await withUsageNote({ ...signedIn, loggedIn: false }, "darwin", async () => null)).toEqual({ ...signedIn, loggedIn: false })
  expect(await withUsageNote(null, "darwin", async () => null)).toBeNull()
})
