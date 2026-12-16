import { expect, test } from "vitest"
import { CODEX_AUTH_STATUS, CODEX_LOGIN, codexAccountEnv, codexAccountFolderLabel, codexAccountNote, parseCodexAuthStatus } from "../../src/server/engine/codex/codexAccounts.js"
import { findSignInUrl } from "../../src/server/usage/signInUrl.js"
import { accountDefaultFolder, accountFolderLabel, accountKinds, accountLoginRun, accountNote, accountStatusRun } from "../../src/server/engine/adapters.js"

test("an account env only points CODEX_HOME at the folder", () => {
  expect(codexAccountEnv("/x/y")).toEqual({ CODEX_HOME: "/x/y" })
})

test("login status: signed in, signed out and unknown", () => {
  const out = (code: number | null, text: string) => parseCodexAuthStatus(text, code)
  expect(out(0, "Logged in using ChatGPT\n")?.loggedIn).toBe(true)
  expect(out(0, "Logged in using an access token")?.loggedIn).toBe(true)
  expect(out(0, "API key configured - sk-...abcd\n")?.loggedIn).toBe(true)
  expect(out(1, "Not logged in\n")).toEqual({ loggedIn: false, email: null, plan: null, expiresAt: null })
  // Unknown text, a mismatched code, an error and no code are never "signed in".
  expect(out(1, "Logged in using ChatGPT")).toBeNull()
  expect(out(0, "Not logged in")).toBeNull()
  expect(out(1, "Error checking login status: boom")).toBeNull()
  expect(out(0, "something new")).toBeNull()
  expect(out(null, "Logged in using ChatGPT")).toBeNull()
  expect(out(0, "x".repeat(5000))).toBeNull()
})

test("login status keeps no text from the output", () => {
  const status = parseCodexAuthStatus("API key configured - sk-secret-1234\n", 0)
  expect(JSON.stringify(status)).not.toContain("sk-")
})

test("the sign-in link is OpenAI's page only, never the localhost one", () => {
  const text = "Starting local login server on http://localhost:1455.\nIf your browser did not open, navigate to this URL to authenticate:\n\nhttps://auth.openai.com/oauth/authorize?client_id=x&state=y\n"
  expect(findSignInUrl(text, CODEX_LOGIN.hosts)).toBe("https://auth.openai.com/oauth/authorize?client_id=x&state=y")
  expect(findSignInUrl("Starting local login server on http://localhost:1455.\n", CODEX_LOGIN.hosts)).toBeNull()
  expect(findSignInUrl("https://evil.example/https://auth.openai.com/x\n", CODEX_LOGIN.hosts)).toBeNull()
  expect(findSignInUrl("https://auth.openai.com.evil.example/x\n", CODEX_LOGIN.hosts)).toBeNull()
})

test("folder names", () => {
  expect(codexAccountFolderLabel(".codex-work")).toBe("work")
  expect(codexAccountFolderLabel(".codex")).toBeNull()
  expect(codexAccountFolderLabel(".claude-work")).toBeNull()
  expect(accountFolderLabel("codex", ".codex-side")).toBe("side")
})

test("the adapter has the Codex account facts", () => {
  expect(accountKinds()).toContain("codex")
  const login = accountLoginRun("codex", "/f")
  expect(login).toMatchObject({ env: { CODEX_HOME: "/f" }, hosts: ["auth.openai.com"], exclusive: "codex" })
  expect(login?.args.at(-1)).toBe("login")
  // The usual login runs with the owner's own environment: no variable set.
  expect(accountStatusRun("codex", null)).toMatchObject({ env: {}, stderr: true })
  expect(accountStatusRun("codex", "/f")).toMatchObject({ env: { CODEX_HOME: "/f" }, stderr: true })
  expect(CODEX_AUTH_STATUS.args).toEqual(["login", "status"])
  expect(accountDefaultFolder("codex")).not.toBeNull()
})

test("the note says what a new account starts without, and warns about a key", () => {
  expect(codexAccountNote({})).toMatch(/without your Codex settings and MCP servers/)
  expect(codexAccountNote({})).not.toMatch(/API_KEY/)
  expect(codexAccountNote({ CODEX_API_KEY: "k" })).toMatch(/CODEX_API_KEY/)
  expect(codexAccountNote({ OPENAI_API_KEY: " " })).not.toMatch(/API_KEY/)
  expect(accountNote("codex")).toMatch(/Codex settings/)
  expect(accountNote("claude")).toBeNull()
})
