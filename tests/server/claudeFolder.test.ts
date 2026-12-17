import { writeFileSync } from "node:fs"
import os from "node:os"
import path from "node:path"
import { expect, test } from "vitest"
import { claudeFolderNow } from "../../src/server/cli/claudeFolderNow.js"
import { resolveClaudeFolder } from "../../src/server/engine/claude/claudeFolder.js"
import { claudeSettingsPath } from "../../src/server/engine/claude/installHook.js"
import { makeTempDirSync } from "./tempDir.js"

test("the default account's folder wins, then CLAUDE_CONFIG_DIR, then ~/.claude", () => {
  expect(resolveClaudeFolder({ defaultAccountFolder: "/a/work", env: { CLAUDE_CONFIG_DIR: "/env" }, home: "/h" })).toBe("/a/work")
  expect(resolveClaudeFolder({ defaultAccountFolder: null, env: { CLAUDE_CONFIG_DIR: "/env" }, home: "/h" })).toBe("/env")
  expect(resolveClaudeFolder({ defaultAccountFolder: null, env: {}, home: "/h" })).toBe(path.join("/h", ".claude"))
  expect(claudeSettingsPath("/x")).toBe(path.join("/x", "settings.json"))
})

function dataDir(settings: object | null, accounts: object | null): string {
  const dir = makeTempDirSync("got6-folder-")
  if (settings !== null) writeFileSync(path.join(dir, "settings.json"), JSON.stringify(settings))
  if (accounts !== null) writeFileSync(path.join(dir, "accounts.json"), JSON.stringify(accounts))
  return dir
}
const ID = "abc123def456"
const accounts = { kinds: { claude: { accounts: [{ id: ID, label: "Work" }], kept: [], fallback: true, defaultId: ID } } }

test("read from the data folder at each call: own folder, added folder, setting off, nothing stored", () => {
  const env = { CLAUDE_CONFIG_DIR: "/env" }
  const on = dataDir({ multiAccounts: true }, accounts)
  expect(claudeFolderNow(on, env, "/h")).toBe(path.join(on, "accounts", "claude", ID))
  const added = dataDir({ multiAccounts: true }, { kinds: { claude: { accounts: [{ id: ID, label: "Work", folder: "/mine/.claude" }], defaultId: ID } } })
  expect(claudeFolderNow(added, env, "/h")).toBe("/mine/.claude")
  expect(claudeFolderNow(dataDir({ multiAccounts: false }, accounts), env, "/h")).toBe("/env")
  expect(claudeFolderNow(dataDir({ multiAccounts: true }, null), env, "/h")).toBe("/env")
  expect(claudeFolderNow(path.join(os.tmpdir(), "got6-nope-dir"), {}, "/h")).toBe(path.join("/h", ".claude"))
  writeFileSync(path.join(on, "accounts.json"), JSON.stringify({ kinds: { claude: { accounts: [{ id: ID, label: "Work" }], defaultId: null } } }))
  expect(claudeFolderNow(on, env, "/h")).toBe("/env")
})
