import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { afterEach, beforeEach, expect, test } from "vitest"
import { CLAUDE_BUILT_INS, claudeConfigDir, claudeGot6Command, commandFromFile, createClaudeCommands, installedPluginPaths, readClaudeCommands, usableEngineNames } from "../../src/server/engine/claude/claudeCommands.js"

let dir: string
let config: string
let project: string

async function put(file: string, text: string): Promise<void> {
  await mkdir(path.dirname(file), { recursive: true })
  await writeFile(file, text)
}

beforeEach(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), "standup-claude-commands-"))
  config = path.join(dir, "config")
  project = path.join(dir, "project")
  await mkdir(project, { recursive: true })
})
afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

const names = (list: { name: string }[]) => list.map((command) => command.name)

test("the config folder follows CLAUDE_CONFIG_DIR", () => {
  expect(claudeConfigDir({ CLAUDE_CONFIG_DIR: " /x/conf " }, "/home/ada")).toBe("/x/conf")
  expect(claudeConfigDir({}, "/home/ada")).toBe(path.join("/home/ada", ".claude"))
})

const builtIn = (name: string) => CLAUDE_BUILT_INS.find((command) => command.name === name)

test("the table only describes names: no may-not-work notes, and no /btw or /artifacts", () => {
  expect(CLAUDE_BUILT_INS.filter((command) => command.note !== undefined)).toEqual([])
  expect(builtIn("code-review")).toMatchObject({ source: "bundled skill" })
  expect(builtIn("pr-comments")).toBeUndefined()
  expect(builtIn("vim")).toBeUndefined()
  expect(builtIn("btw")).toBeUndefined()
  expect(builtIn("artifacts")).toBeUndefined()
  expect(new Set(names([...CLAUDE_BUILT_INS])).size).toBe(CLAUDE_BUILT_INS.length)
})

test("/model, /effort, /rename and /clear are Got6's to do; /clear asks first", () => {
  expect([builtIn("model")?.got6, builtIn("effort")?.got6, builtIn("rename")?.got6, builtIn("clear")?.got6]).toEqual(["model", "effort", "rename", "fresh"])
  expect(builtIn("clear")?.warning).toMatch(/fresh/)
  expect(builtIn("compact")?.got6).toBeUndefined()
  expect(claudeGot6Command("/model sonnet")).toEqual({ action: "model", arg: "sonnet" })
  expect(claudeGot6Command("  /Effort  ")).toEqual({ action: "effort", arg: null })
  expect(claudeGot6Command("/rename new name")).toEqual({ action: "rename", arg: "new name" })
  expect(claudeGot6Command("/clear")).toEqual({ action: "fresh", arg: null })
  expect(claudeGot6Command("/compact")).toBeNull()
  expect(claudeGot6Command("please /model sonnet")).toBeNull()
  expect(claudeGot6Command("/model sonnet\nand more")).toEqual({ action: "model", arg: "sonnet\nand more" })
  expect(claudeGot6Command("/models")).toBeNull()
})

test("a file becomes a command from its frontmatter, else its first line", () => {
  expect(commandFromFile("---\ndescription: Tidy up\nargument-hint: [file]\n---\nbody", "tidy", "user", null, false)).toEqual({ name: "tidy", description: "Tidy up", source: "user", argumentHint: "[file]" })
  expect(commandFromFile("Say hello to the team\n", "hello", "user", null, false)).toEqual({ name: "hello", description: "Say hello to the team", source: "user" })
  expect(commandFromFile("---\nname: own-name\n---\n", "folder", "user skill", "plug", true)?.name).toBe("plug:own-name")
  expect(commandFromFile("---\nuser-invocable: false\n---\n", "hidden", "user skill", null, true)).toBeNull()
  expect(commandFromFile("x", "has space", "user", null, false)).toBeNull()
})

test("the install list gives each plugin's folder", () => {
  const text = JSON.stringify({ version: 2, plugins: { "tools@market": [{ scope: "user", installPath: "/p/tools/1.0" }], "old@m": { installPath: "/p/old" }, "bad@m": [{}] } })
  expect(installedPluginPaths(text)).toEqual([
    { name: "tools", dir: "/p/tools/1.0" },
    { name: "old", dir: "/p/old" },
  ])
  expect(installedPluginPaths("not json")).toEqual([])
})

test("lists built-ins, project and user commands and skills, and installed plugins", async () => {
  // Claude bundles a /ship skill too; the owner's own wins.
  await put(path.join(project, ".claude", "commands", "ship.md"), "---\ndescription: Ship it\n---\n")
  await put(path.join(project, ".claude", "skills", "lint", "SKILL.md"), "---\nname: lint\ndescription: Lint the code\n---\n")
  await put(path.join(config, "commands", "team", "standup.md"), "Write the standup\n")
  await put(path.join(config, "commands", "ship.md"), "---\ndescription: user ship\n---\n")
  await put(path.join(config, "skills", "notes", "SKILL.md"), "---\ndescription: Take notes\n---\n")
  await put(path.join(config, "skills", "SKILL.md"), "---\ndescription: stray\n---\n")
  const pluginDir = path.join(config, "plugins", "cache", "market", "tools", "1.0.0")
  await put(path.join(pluginDir, "skills", "fmt", "SKILL.md"), "---\ndescription: Format\n---\n")
  await put(path.join(pluginDir, "commands", "go.md"), "---\ndescription: Go\n---\n")
  await put(path.join(config, "plugins", "installed_plugins.json"), JSON.stringify({ version: 2, plugins: { "tools@market": [{ installPath: pluginDir }], "away@m": [{ installPath: path.join(dir, "elsewhere") }] } }))
  // In the marketplace but not installed, so never listed.
  await put(path.join(config, "plugins", "marketplaces", "market", "plugins", "other", "skills", "x", "SKILL.md"), "---\ndescription: X\n---\n")

  const list = await readClaudeCommands(config, project)
  expect(names(list)).toEqual(["clear", "effort", "model", "rename", "ship", "lint", "standup", "notes", "tools:go", "tools:fmt"])
  expect(list.find((command) => command.name === "ship")).toMatchObject({ source: "project", description: "Ship it" })
  expect(list.find((command) => command.name === "lint")?.source).toBe("project skill")
  expect(list.find((command) => command.name === "notes")?.source).toBe("user skill")
  expect(list.find((command) => command.name === "tools:fmt")?.source).toBe("plugin (may be off)")
})

test("without an install list the plugin cache's last version is used", async () => {
  await put(path.join(config, "plugins", "cache", "m", "tools", "1.2.0", "skills", "old", "SKILL.md"), "---\ndescription: old\n---\n")
  await put(path.join(config, "plugins", "cache", "m", "tools", "1.10.0", "skills", "new", "SKILL.md"), "---\ndescription: new\n---\n")
  const list = await readClaudeCommands(config, "")
  expect(names(list).filter((name) => name.startsWith("tools:"))).toEqual(["tools:new"])
})

test("a plugin's commands go under its manifest name; a name Claude would refuse skips it", async () => {
  const named = path.join(config, "plugins", "cache", "m", "entry-name", "1.0.0")
  await put(path.join(named, ".claude-plugin", "plugin.json"), JSON.stringify({ name: "tidy-tools" }))
  await put(path.join(named, "commands", "go.md"), "Go\n")
  const odd = path.join(config, "plugins", "cache", "m", "odd", "1.0.0")
  await put(path.join(odd, ".claude-plugin", "plugin.json"), JSON.stringify({ name: "a:b" }))
  await put(path.join(odd, "commands", "go.md"), "Go\n")
  const list = await readClaudeCommands(config, "")
  expect(names(list).filter((name) => name.endsWith(":go"))).toEqual(["tidy-tools:go"])
})

test("missing folders and no engine list give Got6's own four and nothing hardcoded", async () => {
  expect(names(await readClaudeCommands(path.join(dir, "none"), path.join(dir, "none"))).sort()).toEqual(["clear", "effort", "model", "rename"])
})

test("with the engine's list only those are shown, in its order, with disk descriptions and Got6's four", async () => {
  await put(path.join(project, ".claude", "commands", "ship.md"), "---\ndescription: Ship it\n---\n")
  await put(path.join(project, ".claude", "commands", "unlisted.md"), "Not in the engine's list\n")
  const list = await readClaudeCommands(config, project, ["cost", "ship", "mystery", "compact", "ship"])
  expect(names(list)).toEqual(["clear", "effort", "model", "rename", "cost", "ship", "mystery", "compact"])
  expect(list.find((command) => command.name === "ship")).toMatchObject({ source: "project", description: "Ship it" })
  expect(list.find((command) => command.name === "mystery")).toMatchObject({ source: "built-in", description: "" })
  expect(list.find((command) => command.name === "cost")?.description).not.toBe("")
})

test("commands that need the screen, /btw and /artifacts are dropped from the engine's list", () => {
  const dropped = ["config", "login", "logout", "theme", "vim", "terminal-setup", "ide", "resume", "doctor", "permissions", "statusline", "voice", "btw", "artifacts"]
  expect(usableEngineNames([...dropped, "Config", "/Vim", "compact", "bad name", "../x", "a:b"])).toEqual(["compact", "a:b"])
})

test("the engine's list is part of the cache key", async () => {
  const list = createClaudeCommands({ configDir: () => config })
  expect(names(await list(project, ["cost"]))).toContain("cost")
  expect(names(await list(project, ["compact"]))).not.toContain("cost")
  expect(names(await list(project))).not.toContain("compact")
})

test("results are kept for a minute per folder", async () => {
  let clock = 0
  const list = createClaudeCommands({ configDir: () => config, now: () => clock })
  expect(names(await list(project))).not.toContain("late")
  await put(path.join(config, "commands", "late.md"), "Late\n")
  expect(names(await list(project))).not.toContain("late")
  clock = 60_000
  expect(names(await list(project))).toContain("late")
})
