import { mkdtemp, rm } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { expect, test } from "vitest"
import { spawnOwnedProcess } from "../../src/server/engine/ownedProcess.js"
import { openAccountsStore } from "../../src/server/usage/accountsStore.js"
import { readingsFrom } from "../../src/server/usage/accountUsage.js"
import { createAccountProcesses } from "../../src/server/usage/accountLogin.js"
import { CODEX_AUTH_STATUS, CODEX_LOGIN, codexAccountEnv, codexAccountFolderLabel, codexAccountNote, parseCodexAuthStatus } from "../../src/server/engine/codex/codexAccounts.js"
import { findSignInUrl } from "../../src/server/usage/signInUrl.js"
import { accountOwner, accountDefaultFolder, accountFolderLabel, accountKinds, accountLoginRun, accountNote, accountStatusRun } from "../../src/server/engine/adapters.js"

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
  // Claude's sign-ins are not held up by each other.
  expect(accountLoginRun("claude", "/f")).not.toHaveProperty("exclusive")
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

// The whole sign-in and status path against the fake codex (a node script): never the real CLI, no browser, no network.
const FAKE = fileURLToPath(new URL("../fixtures/fake-codex.mjs", import.meta.url))

test("sign-in and status end to end: signed out, the link (not the localhost one), then signed in; a second login waits", async () => {
  const folder = await mkdtemp(path.join(os.tmpdir(), "got6-codex-login-"))
  const processes = createAccountProcesses({ spawn: spawnOwnedProcess, cwd: os.tmpdir() })
  try {
    const env = { CODEX_HOME: folder, FAKE_CODEX_LOGIN_MS: "400" }
    const status = () => processes.runOnce({ command: process.execPath, args: [FAKE, "login", "status"], env: { ...process.env, ...env } as Record<string, string>, stderr: true }, parseCodexAuthStatus)
    expect((await status())?.loggedIn).toBe(false)
    const run = { command: process.execPath, args: [FAKE, "login"], env: { ...process.env, ...env } as Record<string, string>, hosts: CODEX_LOGIN.hosts, exclusive: "codex" }
    const started = await processes.startLogin("codex/a", run)
    expect(started).toEqual({ ok: true, url: "https://auth.openai.com/oauth/authorize?client_id=fake&state=abc", state: "waiting" })
    expect(await processes.startLogin("codex/b", run)).toEqual({ ok: false, error: "busy" })
    await new Promise<void>((resolve, reject) => {
      const at = Date.now()
      const tick = (): void => (processes.loginState("codex/a").state === "done" ? resolve() : Date.now() - at > 5000 ? reject(new Error("login did not end")) : void setTimeout(tick, 25))
      tick()
    })
    expect((await status())?.loggedIn).toBe(true)
  } finally {
    processes.stopAll()
    await rm(folder, { recursive: true, force: true })
  }
}, 20_000)

test("a failed login is a failure, and the status stays signed out", async () => {
  const folder = await mkdtemp(path.join(os.tmpdir(), "got6-codex-login-"))
  const processes = createAccountProcesses({ spawn: spawnOwnedProcess, cwd: os.tmpdir() })
  try {
    const env = { ...process.env, CODEX_HOME: folder, FAKE_CODEX_LOGIN_MS: "20", FAKE_CODEX_LOGIN_FAIL: "1" } as Record<string, string>
    await processes.startLogin("codex/a", { command: process.execPath, args: [FAKE, "login"], env, hosts: CODEX_LOGIN.hosts })
    await new Promise((resolve) => setTimeout(resolve, 300))
    expect(processes.loginState("codex/a")).toEqual({ state: "failed", error: "failed" })
    expect((await processes.runOnce({ command: process.execPath, args: [FAKE, "login", "status"], env, stderr: true }, parseCodexAuthStatus))?.loggedIn).toBe(false)
  } finally {
    processes.stopAll()
    await rm(folder, { recursive: true, force: true })
  }
}, 20_000)

// #155: an agent stopped by its limit waits for the limit of the account it runs on, not the usual login's.
test("a Codex agent on an account reports and waits under that account's own owner label", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "got6-codex-owner-"))
  try {
    const store = openAccountsStore({ dir, enabled: () => true, newId: () => "acc0001", followsSession: () => true })
    const work = (await store.add("codex", "Work"))!
    const onWork = { paneId: "p1", name: "a", agentType: "codex" }
    const usual = { paneId: "p2", name: "b", agentType: "codex" }
    await store.setAgent(onWork, "codex", work.id)
    store.folderFor({ kind: "codex", agent: onWork, space: { id: "w", label: "w" }, lead: false, fresh: true })
    store.folderFor({ kind: "codex", agent: usual, space: { id: "w", label: "w" }, lead: false, fresh: true })
    expect(accountOwner(store, onWork)).toBe("Codex - Work")
    expect(accountOwner(store, usual)).toBeUndefined()
    // The account's own full window is what its agents wait for; the usual login's reading is not used.
    const usage = [{ owner: "Codex - Work", fiveHour: { percent: 100, resetsAt: 9 }, sevenDay: null, at: 1, problem: null }, { owner: "Codex", fiveHour: { percent: 1, resetsAt: 5 }, sevenDay: null, at: 1, problem: null }]
    expect(readingsFrom(usage, "Codex", [{ id: null, label: "Default" }, { id: work.id, label: "Work" }])).toEqual([
      { id: null, windows: [{ percent: 1, resetsAt: 5 }, null] },
      { id: work.id, windows: [{ percent: 100, resetsAt: 9 }, null] },
    ])
    await store.settled()
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
