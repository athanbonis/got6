import { mkdir, writeFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { afterEach, beforeEach, expect, test, vi } from "vitest"
import { adapterFor, agentsRecentFolders, planAccounts } from "../../src/server/engine/adapters.js"
import { claudeFolderNow } from "../../src/server/cli/claudeFolderNow.js"
import { claudeConfigDir } from "../../src/server/engine/claude/claudeCommands.js"
import { setClaudeFolderSource } from "../../src/server/engine/claude/claudeFolderSource.js"
import { makeTempDir, removeTempDir } from "./tempDir.js"

// The Default login's Claude folder follows the default account (multiple accounts on), else CLAUDE_CONFIG_DIR.

const ID = "abc123def456"
let root: string
let work: string

beforeEach(async () => {
  root = await makeTempDir("default-login-")
  work = path.join(root, "work-claude")
  await mkdir(path.join(root, "data"), { recursive: true })
  await writeFile(path.join(root, "data", "settings.json"), JSON.stringify({ multiAccounts: true }))
  await writeFile(path.join(root, "data", "accounts.json"), JSON.stringify({ kinds: { claude: { accounts: [{ id: ID, label: "Work", folder: work }], defaultId: ID } } }))
  setClaudeFolderSource(() => claudeFolderNow(path.join(root, "data")))
  vi.stubEnv("CLAUDE_CONFIG_DIR", path.join(root, "env-claude"))
})
afterEach(async () => {
  vi.unstubAllEnvs()
  setClaudeFolderSource(() => claudeConfigDir(process.env, os.homedir()))
  await removeTempDir(root)
})

test("setup's recent projects read the default account's folder, not CLAUDE_CONFIG_DIR", async () => {
  for (const [dir, cwd] of [["work-claude", "/work/proj"], ["env-claude", "/env/proj"]] as const) {
    await mkdir(path.join(root, dir, "projects", "-p"), { recursive: true })
    await writeFile(path.join(root, dir, "projects", "-p", "s.jsonl"), `{"cwd":"${cwd}"}\n`)
  }
  expect((await agentsRecentFolders(0, () => undefined)).map((f) => f.folder)).toContain("/work/proj")
  expect((await agentsRecentFolders(0, () => undefined)).map((f) => f.folder)).not.toContain("/env/proj")
})

test("skills come from the default account's folder", async () => {
  await mkdir(path.join(work, "skills", "demo"), { recursive: true })
  await writeFile(path.join(work, "skills", "demo", "SKILL.md"), "---\nname: demo\ndescription: d\n---\n")
  expect((await adapterFor("claude")?.listSkills?.())?.map((s) => s.command)).toEqual(["/demo"])
  expect(await adapterFor("claude")?.skillCommand?.("demo")).toBe("/demo")
})

test("slash commands come from the default account's folder", async () => {
  await mkdir(path.join(work, "commands"), { recursive: true })
  await writeFile(path.join(work, "commands", "ship.md"), "---\ndescription: Ship it\n---\nbody\n")
  const names = (await adapterFor("claude")?.commands?.(root))?.map((c) => c.name)
  expect(names).toContain("ship")
})

test("the Default login's usage reads the default account's login file", async () => {
  const source = planAccounts().find((account) => account.kind === "claude")?.source
  const read: string[] = []
  await source?.read({ fetch: async () => new Response("{}"), env: process.env, homedir: root, platform: "linux", now: () => 0, readFile: async (file) => (read.push(file), null) })
  expect(read).toEqual([path.join(work, ".credentials.json")])
})

test("with multiple accounts off it is still CLAUDE_CONFIG_DIR", async () => {
  await writeFile(path.join(root, "data", "settings.json"), JSON.stringify({ multiAccounts: false }))
  const source = planAccounts().find((account) => account.kind === "claude")?.source
  const read: string[] = []
  await source?.read({ fetch: async () => new Response("{}"), env: process.env, homedir: root, platform: "linux", now: () => 0, readFile: async (file) => (read.push(file), null) })
  expect(read).toEqual([path.join(root, "env-claude", ".credentials.json")])
})
